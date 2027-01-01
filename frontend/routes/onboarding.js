/**
 * Onboarding API (sql/71_user_onboarding.sql), mounted at /api/onboarding.
 *
 *   GET  /            { enabled, row, experience, finished, skipped }   never fails when the switch is off: { enabled: false }
 *   PUT  /            { step: 1-5, ...that step's answers }    saves one step
 *   POST /complete    all answers there -> pre-fills Auto Apply setup, returns the experience
 *   POST /skip        not now: the questions are not shown by themselves again; they can still be answered later
 *   POST /experience  { experience: 'tech' | 'all' }           the switch in Me / Profile
 *   GET  /matches     jobs per role from aa_role_counts
 *   GET  /questions   the extra setup questions for the field the user wants to work in, with saved answers
 *   PUT  /questions   { answers: { key: value } }              '' or null clears one
 *
 * Everything except GET / needs a signed-in user and the all-roles switch (lib/autoapply/allRoles.js).
 */
import express from "express";
import { supabaseAdmin } from "../lib/supabaseAdmin.js";
import { optionalAuth, requireAuth } from "../lib/requireAuth.js";
import { makeLimiter } from "../lib/rateKeys.js";
import { RouteError, allRolesOn, missingTable, requireAllRoles, wrapRoute } from "../lib/autoapply/allRoles.js";
import { FIELD_BY_ID, wantedField } from "../lib/autoapply/roleCatalog.js";
import { LAST_STEP, experienceFor, nextOpenStep, prefill, validateStep } from "../lib/autoapply/onboardingData.js";
import { FIELD_QUESTION_KEYS, checkFieldAnswer, fieldQuestionsFor } from "../lib/autoapply/fieldQuestions.js";

const TABLE = "user_onboarding";

export async function getOnboarding(db, userId) {
  const { data, error } = await db.from(TABLE).select("*").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data || null;
}

const publicRow = (r) => (r ? {
  goal: r.goal || null, field_id: r.field_id || null, roles: r.roles || [], years: r.years || null, country: r.country || null,
  cities: r.cities || [], remote: r.remote !== false, step: r.step || 1, experience: r.experience || null,
  completed_at: r.completed_at || null,
} : null);

const stateOf = (r) => ({
  enabled: true,
  row: publicRow(r),
  // until onboarding is finished the site stays as it is today
  experience: r && r.completed_at ? r.experience || "tech" : "tech",
  finished: !!(r && r.completed_at),
  skipped: !!(r && r.skipped_at && !r.completed_at),
});

export function createOnboardingRouter({ db = supabaseAdmin, env = process.env, authenticate = requireAuth, maybeAuth = optionalAuth, limiter, now = () => new Date() } = {}) {
  const router = express.Router();
  const write = limiter || makeLimiter({ windowMs: 60_000, max: 60, message: { error: { code: "rate_limited", message: "Too many changes. Wait a minute and try again." } } });
  const body = express.json({ limit: "32kb" });
  const gate = [authenticate, requireAllRoles(env)];

  router.get("/", maybeAuth, wrapRoute("onboarding", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!allRolesOn(req.user, env)) return res.json({ enabled: false });
    if (!req.user) return res.json({ enabled: true, row: null, experience: "tech", finished: false });
    try {
      res.json(stateOf(await getOnboarding(db, req.user.id)));
    } catch (e) {
      if (!missingTable(e)) throw e;
      console.warn("[onboarding] sql/71 not applied; the site stays as before");
      res.json({ enabled: false });
    }
  }));

  router.put("/", ...gate, write, body, wrapRoute("onboarding/save", async (req, res) => {
    const step = Number(req.body && req.body.step);
    const { patch, errors } = validateStep(step, req.body || {});
    if (Object.keys(errors).length) {
      const e = new RouteError(400, "invalid_input", Object.values(errors)[0]);
      e.fields = errors;
      throw e;
    }
    const old = await getOnboarding(db, req.user.id);
    const next = { ...(old || {}), ...patch };
    // After onboarding, a view the user chose in Me / Profile stays until an answer really changes where they belong.
    const is = experienceFor(next);
    const kept = old && old.completed_at && experienceFor(old) === is ? old.experience : null;
    const row = {
      ...patch,
      user_id: req.user.id,
      step: Math.max(Number(old && old.step) || 1, Math.min(LAST_STEP, step + 1)),
      experience: kept || is || (old && old.experience) || null,
      updated_at: now().toISOString(),
    };
    const { data, error } = await db.from(TABLE).upsert(row, { onConflict: "user_id" }).select("*").single();
    if (error) throw error;
    // answers edited after onboarding was finished keep Auto Apply setup in step with them
    if (data.completed_at && step >= 3) await prefill(db, req.user.id, data, { previousRoles: (old && old.roles) || [] });
    res.json(stateOf(data));
  }));

  router.post("/complete", ...gate, write, wrapRoute("onboarding/complete", async (req, res) => {
    const old = await getOnboarding(db, req.user.id);
    const open = nextOpenStep(old);
    if (open <= LAST_STEP) throw new RouteError(409, "step_missing", "Answer the earlier steps first.", { step: open });
    await prefill(db, req.user.id, old, { previousRoles: old.roles });
    const at = now().toISOString();
    const { data, error } = await db.from(TABLE)
      .update({ completed_at: old.completed_at || at, skipped_at: null, step: LAST_STEP, experience: (old.completed_at && old.experience) || experienceFor(old), updated_at: at })
      .eq("user_id", req.user.id).select("*").single();
    if (error) throw error;
    res.json(stateOf(data));
  }));

  router.post("/skip", ...gate, write, wrapRoute("onboarding/skip", async (req, res) => {
    const old = await getOnboarding(db, req.user.id);
    if (old && (old.completed_at || old.skipped_at)) return res.json(stateOf(old));
    const at = now().toISOString();
    const { data, error } = await db.from(TABLE).upsert({ user_id: req.user.id, skipped_at: at, updated_at: at }, { onConflict: "user_id" }).select("*").single();
    if (error) throw error;
    res.json(stateOf(data));
  }));

  router.post("/experience", ...gate, write, body, wrapRoute("onboarding/experience", async (req, res) => {
    const experience = req.body && req.body.experience;
    if (!["tech", "all"].includes(experience)) throw new RouteError(400, "invalid_input", "Choose one of the two.");
    const old = await getOnboarding(db, req.user.id);
    if (!old || !old.completed_at) throw new RouteError(409, "step_missing", "Finish setup first.", { step: Math.min(LAST_STEP, nextOpenStep(old)) });
    const { data, error } = await db.from(TABLE).update({ experience, updated_at: now().toISOString() }).eq("user_id", req.user.id).select("*").single();
    if (error) throw error;
    res.json(stateOf(data));
  }));

  router.get("/matches", ...gate, wrapRoute("onboarding/matches", async (req, res) => {
    const row = await getOnboarding(db, req.user.id);
    const roles = (row && row.roles) || [];
    if (!roles.length || !row.country) return res.json({ country: (row && row.country) || null, total: null, roles: [], updated_at: null });
    const { data, error } = await db.from("aa_role_counts").select("role, n, updated_at").eq("country", row.country).in("role", roles);
    if (error) throw error;
    const by = new Map((data || []).map((r) => [r.role, r]));
    const list = roles.map((role) => ({ role, n: by.has(role) ? Number(by.get(role).n) || 0 : null }));
    const known = list.filter((r) => r.n !== null);
    res.json({
      country: row.country,
      total: known.length ? known.reduce((a, r) => a + r.n, 0) : null,       // one job can match two roles, so this is an upper bound
      roles: list,
      updated_at: (data || []).map((r) => r.updated_at).sort().pop() || null,
    });
  }));

  async function questionsFor(userId) {
    const row = await getOnboarding(db, userId);
    const f = FIELD_BY_ID.get(row && wantedField(row.roles, row.field_id));
    const questions = fieldQuestionsFor({ field: f ? { id: f.id, tech: f.tech } : null, years: row && row.years });
    const { data, error } = await db.from("aa_answers").select("question_key, answer").eq("user_id", userId).in("question_key", [...FIELD_QUESTION_KEYS]);
    if (error) throw error;
    return { questions, answers: Object.fromEntries((data || []).map((r) => [r.question_key, r.answer])) };
  }

  router.get("/questions", ...gate, wrapRoute("onboarding/questions", async (req, res) => res.json(await questionsFor(req.user.id))));

  router.put("/questions", ...gate, write, body, wrapRoute("onboarding/questions/save", async (req, res) => {
    const input = req.body && req.body.answers;
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new RouteError(400, "invalid_input", "answers must be an object.");
    const uid = req.user.id;
    const { questions } = await questionsFor(uid);
    const byKey = new Map(questions.map((q) => [q.key, q]));
    const errors = {};
    const upserts = [];
    const clears = [];
    for (const [key, raw] of Object.entries(input)) {
      const q = byKey.get(key);
      if (!q) { errors[String(key).slice(0, 60)] = "This question is not part of your setup."; continue; }
      const r = checkFieldAnswer(q, raw);
      if (!r.ok) errors[key] = r.message;
      else if (r.value) upserts.push({ user_id: uid, question_key: key, answer: r.value, source: "user", updated_at: now().toISOString() });
      else clears.push(key);
    }
    if (Object.keys(errors).length) {
      const e = new RouteError(400, "invalid_input", Object.values(errors)[0]);
      e.fields = errors;
      throw e;
    }
    if (upserts.length) {
      const { error } = await db.from("aa_answers").upsert(upserts, { onConflict: "user_id,question_key" });
      if (error) throw error;
    }
    if (clears.length) {
      const { error } = await db.from("aa_answers").delete().eq("user_id", uid).in("question_key", clears);
      if (error) throw error;
    }
    res.json(await questionsFor(uid));
  }));

  return router;
}
