/**
 * AI job titles and job index searches (sql/72_aa_role_index.sql), mounted at /api/titles.
 *
 *   POST /             the title list for the user's roles, at once: stored, or from the role catalogue while the AI makes a
 *                      better one in the background (one call per profile hash); `pending` = ask again in a moment
 *   PUT  /             { hash, titles: [{ t, kind, on }] }   the user confirmed the list
 *   POST /search       { titles: [..], remote?, wide? }      asks the control service for counts -> { id }
 *   (wide = whole country and remote) GET /search/:id   { status: queued | done | failed, total, by_title, sample }
 *   POST /start        { hash, size, window_days?, limit?, remote?, wide? }  starts with the confirmed titles; wide: false = no close titles
 *
 * Signed-in users with the all-roles switch only. The AI sees roles, skills, years and level; never a name or contact.
 */
import express from "express";
import { supabaseAdmin } from "../lib/supabaseAdmin.js";
import { requireAuth } from "../lib/requireAuth.js";
import { makeLimiter } from "../lib/rateKeys.js";
import { getUserPlan as realGetUserPlan, requiresActivePlan as realRequiresActivePlan } from "../lib/entitlements.js";
import { startBatch as realStartBatch } from "../lib/autoapply/wallet.js";
import { autoApplyRequiresPlan } from "../lib/autoapply/limits.js";
import { RouteError, missingTable, requireAllRoles, wrapRoute } from "../lib/autoapply/allRoles.js";
import { FIELD_BY_ID, cleanRole, cleanRoles, isCareerChange, wantedField } from "../lib/autoapply/roleCatalog.js";
import { YEAR_BAND } from "../lib/autoapply/onboardingData.js";
import { applyCountryOf, COUNTRY_WIDE, GENERIC_ANYWHERE } from "../lib/autoapply/applyCountry.js";
import { MAX_TITLES, buildTitleSet, cleanSkills, confirmTitles, fallbackTitles, profileHash, wideTitles } from "../lib/autoapply/titleSets.js";
import { getOnboarding } from "./onboarding.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AI_LISTS_PER_DAY = 10;                           // per user; after that the catalogue answers
const RETRY_AI_MS = 24 * 3600 * 1000;                  // a catalogue list nobody confirmed is tried with the AI again
const REUSE_SEARCH_MS = 10 * 60 * 1000;
const QUEUE_TIMEOUT_MS = 45_000;                       // the control service answers in about 3 s; after this it is not there

const bad = (m) => new RouteError(400, "invalid_input", m);
const anywhere = (l) => l === "Remote" || GENERIC_ANYWHERE.has(l.trim().toLowerCase()) || l.trim().toLowerCase() in COUNTRY_WIDE;

/** Years of experience -> onboarding band. */
function bandOf(n) {
  if (!Number.isFinite(n) || n < 0) return null;
  return n < 1 ? "0" : n < 3 ? "1-2" : n < 6 ? "3-5" : n < 10 ? "6-9" : "10+";
}

/** What a search needs to know about this user, from onboarding first and Auto Apply setup second. */
export async function searchProfile(db, userId) {
  let ob = null;
  try { ob = await getOnboarding(db, userId); } catch (e) { if (!missingTable(e)) throw e; }
  const [{ data: prof, error: pErr }, { data: ans, error: aErr }] = await Promise.all([
    db.from("aa_profiles").select("prefs, profile").eq("user_id", userId).maybeSingle(),
    db.from("aa_answers").select("question_key, answer").eq("user_id", userId).in("question_key", ["facts.total_experience_years", "facts.relevant_experience_years", "fields.country", "fields.first_name", "fields.last_name"]),
  ]);
  if (pErr) throw pErr;
  if (aErr) throw aErr;
  const prefs = (prof && prof.prefs) || {};
  const resume = (prof && prof.profile) || {};
  const answers = Object.fromEntries((ans || []).map((r) => [r.question_key, r.answer]));
  const picked = cleanRoles((ob && (ob.roles || []).length ? ob.roles : prefs.titles) || []);
  const roles = picked.ok ? picked.value : [];
  const number = (key) => (answers[key] === undefined ? NaN : Number.parseFloat(answers[key]));
  const exact = number("facts.total_experience_years");
  const relevant = number("facts.relevant_experience_years");
  const current = (ob && ob.field_id) || null;
  const change = isCareerChange(roles, current);
  const years = (ob && ob.years) || bandOf(exact);
  // the saved Auto Apply locations are what the batch itself uses, so counts follow them
  const locations = Array.isArray(prefs.locations) && prefs.locations.length ? prefs.locations.map(String) : null;
  const cities = locations ? locations.filter((l) => !anywhere(l)) : (ob && ob.cities) || [];
  const name = [resume.name, answers["fields.first_name"], answers["fields.last_name"]].filter(Boolean).join(" ");
  return {
    roles,
    fieldId: wantedField(roles, current),
    change,
    currentField: change ? FIELD_BY_ID.get(current).label : null,
    years,
    // years in the old job do not count in the new one, so without an answer the search does not filter by years
    yearsNumber: change ? (Number.isFinite(relevant) ? relevant : null) : Number.isFinite(exact) ? exact : years ? YEAR_BAND[years].mid : null,
    skills: cleanSkills(resume.skills, { name }),
    country: applyCountryOf(prefs, answers, ob && ob.country),
    cities,
    remote: locations ? locations.includes("Remote") : !ob || ob.remote !== false,
    prefs,
  };
}

const publicProfile = (p) => ({ roles: p.roles, years: p.years, country: p.country, cities: p.cities, remote: p.remote });
const publicSet = (r) => ({ hash: r.profile_hash, titles: r.titles, source: r.source, confirmed_at: r.confirmed_at || null });

export function createTitlesRouter({ db = supabaseAdmin, env = process.env, authenticate = requireAuth, limiters = {}, build = buildTitleSet, startBatch = realStartBatch,
  getUserPlan = realGetUserPlan, requiresActivePlan = realRequiresActivePlan, now = () => new Date() } = {}) {
  const router = express.Router();
  const over = { error: { code: "rate_limited", message: "Too many requests. Wait a minute and try again." } };
  const makeLimit = limiters.make || makeLimiter({ windowMs: 60_000, max: 12, message: over });
  const searchLimit = limiters.search || makeLimiter({ windowMs: 60_000, max: 30, message: over });
  const pollLimit = limiters.poll || makeLimiter({ windowMs: 60_000, max: 120, message: over });
  const startLimit = limiters.start || makeLimiter({ windowMs: 60_000, max: 6, message: over });
  const body = express.json({ limit: "32kb" });
  router.use(authenticate, requireAllRoles(env));

  const getSet = async (uid, hash) => {
    const { data, error } = await db.from("aa_title_sets").select("*").eq("user_id", uid).eq("profile_hash", hash).maybeSingle();
    if (error) throw error;
    return data || null;
  };

  const making = new Map();                            // `${uid}:${hash}` -> promise: two tabs or a double render make one call
  const tried = new Map();                             // same key -> when the AI was last asked (per process)
  /** The AI list replaces the catalogue one, unless the user confirmed that in the meantime. */
  async function improve(uid, p, hash) {
    const set = await build({ roles: p.roles, skills: p.skills, years: p.years, fieldId: p.fieldId, change: p.change, currentField: p.currentField }, { useAi: true });
    const patch = { updated_at: now().toISOString(), ...(set.source === "ai" ? { titles: set.titles, source: "ai" } : {}) };
    const { error } = await db.from("aa_title_sets").update(patch).eq("user_id", uid).eq("profile_hash", hash).is("confirmed_at", null);
    if (error) throw error;
  }
  async function aiAllowed(uid, hash) {
    const since = new Date(now().getTime() - 24 * 3600 * 1000).toISOString();
    const { data, error } = await db.from("aa_title_sets").select("profile_hash").eq("user_id", uid).gte("updated_at", since).limit(AI_LISTS_PER_DAY + 1);
    if (error) throw error;
    return (data || []).filter((r) => r.profile_hash !== hash).length < AI_LISTS_PER_DAY;
  }

  router.post("/", makeLimit, wrapRoute("titles", async (req, res) => {
    const uid = req.user.id;
    const p = await searchProfile(db, uid);
    if (!p.roles.length) throw new RouteError(409, "roles_missing", "Choose the roles you want first.");
    const hash = profileHash(p);
    const k = `${uid}:${hash}`;
    let set = await getSet(uid, hash);
    if (!set) {
      const { error } = await db.from("aa_title_sets").upsert({ user_id: uid, profile_hash: hash, titles: fallbackTitles(p), source: "catalog", confirmed_at: null, updated_at: now().toISOString() },
        { onConflict: "user_id,profile_hash", ignoreDuplicates: true });
      if (error) throw error;
      set = await getSet(uid, hash);
    }
    if (set.source === "catalog" && !set.confirmed_at && !making.has(k) && !(now().getTime() - (tried.get(k) ?? -Infinity) < RETRY_AI_MS)) {
      making.set(k, (async () => { if (await aiAllowed(uid, hash)) await improve(uid, p, hash); })()
        .catch((e) => console.warn("[titles] list not improved:", String((e && e.message) || e).slice(0, 200)))
        .finally(() => { making.delete(k); if (tried.size > 5000) tried.clear(); tried.set(k, now().getTime()); }));
    }
    res.json({ set: publicSet(set), profile: publicProfile(p), pending: making.has(k) });
  }));

  async function confirm(uid, hash, titles) {
    const set = typeof hash === "string" ? await getSet(uid, hash) : null;
    if (!set) throw new RouteError(404, "not_found", "This list is out of date. Open the page again.");
    const c = confirmTitles(titles, set.titles);
    if (!c.ok) throw bad(c.message);
    const at = now().toISOString();
    const { data, error } = await db.from("aa_title_sets").update({ titles: c.titles, confirmed_at: at, updated_at: at }).eq("user_id", uid).eq("profile_hash", hash).select("*").single();
    if (error) throw error;
    return data;
  }
  router.put("/", searchLimit, body, wrapRoute("titles/confirm", async (req, res) => {
    const b = req.body || {};
    res.json({ set: publicSet(await confirm(req.user.id, b.hash, b.titles)) });
  }));

  const publicSearch = (r) => {
    const late = r.status === "queued" && now().getTime() - new Date(r.requested_at).getTime() > QUEUE_TIMEOUT_MS;
    return { id: r.id, status: late ? "failed" : r.status, total: r.total ?? null, by_title: r.by_title || null, sample: Array.isArray(r.sample) ? r.sample.slice(0, 5) : [] };
  };

  router.post("/search", searchLimit, body, wrapRoute("titles/search", async (req, res) => {
    const b = req.body || {};
    const uid = req.user.id;
    if (!Array.isArray(b.titles) || !b.titles.length || b.titles.length > MAX_TITLES) throw bad(`Send 1 to ${MAX_TITLES} titles.`);
    const titles = [];
    for (const t of b.titles) {
      const c = cleanRole(t);
      if (!c.ok) throw bad(c.message);
      if (!titles.includes(c.value)) titles.push(c.value);
    }
    titles.sort();
    const p = await searchProfile(db, uid);
    const want = { titles, country: p.country, cities: b.wide === true ? [] : [...p.cities].sort(), remote: b.wide === true || (b.remote === undefined ? p.remote : b.remote === true), years: p.yearsNumber };
    const since = new Date(now().getTime() - REUSE_SEARCH_MS).toISOString();
    const { data: recent, error: rErr } = await db.from("aa_index_searches").select("*").eq("user_id", uid).gte("requested_at", since).order("requested_at", { ascending: false }).limit(20);
    if (rErr) throw rErr;
    const sig = (r) => JSON.stringify([r.titles, r.country, r.cities || [], r.remote, r.years === null || r.years === undefined ? null : Number(r.years)]);
    const same = (recent || []).find((r) => sig(r) === sig(want) && publicSearch(r).status !== "failed");
    if (same) return res.json(publicSearch(same));
    const { data, error } = await db.from("aa_index_searches").insert({ user_id: uid, ...want, status: "queued", requested_at: now().toISOString() }).select("*").single();
    if (error) throw error;
    res.status(202).json(publicSearch(data));
  }));

  router.get("/search/:id", pollLimit, wrapRoute("titles/search/get", async (req, res) => {
    if (!UUID_RE.test(req.params.id)) throw new RouteError(404, "not_found", "Search not found.");
    const { data, error } = await db.from("aa_index_searches").select("*").eq("id", req.params.id).eq("user_id", req.user.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new RouteError(404, "not_found", "Search not found.");
    res.set("Cache-Control", "private, no-store");
    res.json(publicSearch(data));
  }));

  router.post("/start", startLimit, body, wrapRoute("titles/start", async (req, res) => {
    if (env.AUTOAPPLY_ENABLED !== "1") throw new RouteError(404, "not_enabled", "Auto Apply is not available yet.");
    const b = req.body || {};
    const uid = req.user.id;
    const set = typeof b.hash === "string" ? await getSet(uid, b.hash) : null;
    if (!set || !set.confirmed_at) throw new RouteError(409, "titles_not_confirmed", "Check the job titles first.");
    const titles = set.titles.filter((x) => x.on).map((x) => x.t);
    if (!titles.length) throw bad("Tick at least one job title.");
    const limit = b.limit === undefined || b.limit === null ? null : Number(b.limit);
    if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit >= Number(b.size))) throw bad("limit must be smaller than size.");
    if (b.remote === true) {                           // "Search wider": remote jobs are added to the saved locations
      const { prefs } = await searchProfile(db, uid);
      if (Array.isArray(prefs.locations) && !prefs.locations.includes("Remote")) {
        const { error } = await db.from("aa_profiles").update({ prefs: { ...prefs, locations: [...prefs.locations, "Remote"] } }).eq("user_id", uid);
        if (error) throw error;
      }
    }

    const gate = autoApplyRequiresPlan(env) ? { requiresActivePlan, getUserPlan } : { requiresActivePlan: async () => ({ ok: true }) };
    const out = await startBatch({ db, ...gate, userId: uid, body: { size: b.size, window_days: b.window_days }, must: [], titles, wide: b.wide === false ? [] : wideTitles(set.titles), limit, now: now() });
    res.json({ batch: out.batch, wallet: out.wallet });
  }));

  return router;
}
