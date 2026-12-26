/**
 * Onboarding answers: validation per step, which experience they lead to, and what they pre-fill in Auto Apply setup so
 * nothing is asked twice. Pure except prefill(), which writes through the injected service-role client.
 */
import { FIELD_BY_ID, cleanRoles, isCareerChange, isTechRole } from "./roleCatalog.js";
import { SCHEMA_BY_KEY, MIN_SCORE_DEFAULT, LOCATION_OPTIONS, MAX_LOCATIONS, anywhereFor, checkAnswer, fmtNum, locationUiOptions } from "./setupOptions.js";
import { APPLY_COUNTRIES, countryNameFor } from "./applyCountry.js";

export const GOALS = ["apply", "prepare", "both"];
export const YEARS = ["0", "1-2", "3-5", "6-9", "10+"];
export const LAST_STEP = 5;
/** Lowest and highest whole years of each band; `mid` is what the job index search is asked with. */
export const YEAR_BAND = { "0": { min: 0, max: 0, mid: 0 }, "1-2": { min: 1, max: 2.99, mid: 2 }, "3-5": { min: 3, max: 5.99, mid: 4 }, "6-9": { min: 6, max: 9.99, mid: 7 }, "10+": { min: 10, max: 60, mid: 12 } };

const CITY_RE = /^[\p{L}\p{M}][\p{L}\p{M} .,'’()/-]*$/u;

/**
 * tech = the current site; all = the Auto Apply app. The roles somebody wants decide, not the job they have now: a
 * software engineer who wants HR roles gets the Auto Apply app. Only preparing for interviews always means tech.
 */
export function experienceFor({ goal, field_id: fieldId, roles } = {}) {
  if (goal === "prepare") return "tech";
  const f = FIELD_BY_ID.get(fieldId);
  if ((roles || []).length) {
    const now = f ? f.tech : true;
    return roles.every((r) => isTechRole(r) ?? now) ? "tech" : "all";
  }
  if (goal === "both") return "tech";
  if (!f) return null;
  return f.tech ? "tech" : "all";
}

function cleanCities(list, country) {
  if (list === undefined || list === null) return { ok: true, value: [] };
  if (!Array.isArray(list)) return { ok: false, message: "Cities must be a list." };
  const known = [...locationUiOptions(country), ...(country === "IN" ? LOCATION_OPTIONS : [])];
  const out = [];
  for (const raw of list.slice(0, 50)) {
    if (typeof raw !== "string") return { ok: false, message: "A city must be text." };
    const t = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
    if (!t) continue;
    if (t.length < 2 || t.length > 60 || !CITY_RE.test(t)) return { ok: false, message: "Use letters only for a city." };
    const hit = known.find((x) => x.value.toLowerCase() === t.toLowerCase() || x.label.toLowerCase() === t.toLowerCase());
    if (hit && hit.value === "Remote") continue;                    // remote has its own checkbox
    if (hit && hit.value === anywhereFor(country)) continue;        // no city = anywhere in the country
    const v = hit ? hit.value : t;
    if (!out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  if (out.length > MAX_LOCATIONS - 1) return { ok: false, message: `Pick at most ${MAX_LOCATIONS - 1} cities.` };
  return { ok: true, value: out };
}

/** Validate one step's body -> { patch, errors }. Only the fields of that step are read. */
export function validateStep(step, body = {}) {
  const errors = {};
  const patch = {};
  if (step === 1) {
    if (GOALS.includes(body.goal)) patch.goal = body.goal;
    else errors.goal = "Choose what you need help with.";
  } else if (step === 2) {
    if (FIELD_BY_ID.has(body.field_id)) patch.field_id = body.field_id;
    else errors.field_id = "Choose the field you work in.";
  } else if (step === 3) {
    const r = cleanRoles(body.roles);
    if (r.ok) patch.roles = r.value;
    else errors.roles = r.message;
  } else if (step === 4) {
    if (YEARS.includes(body.years)) patch.years = body.years;
    else errors.years = "Choose your years of experience.";
    if (APPLY_COUNTRIES.includes(body.country)) patch.country = body.country;
    else errors.country = "Choose a country.";
    if (patch.country) {
      const c = cleanCities(body.cities, patch.country);
      if (c.ok) patch.cities = c.value;
      else errors.cities = c.message;
    }
    if (body.remote !== undefined && typeof body.remote !== "boolean") errors.remote = "Remote must be yes or no.";
    else patch.remote = body.remote !== false;
  } else if (step !== 5) errors.step = "Unknown step.";
  return { patch, errors };
}

/** The first step still missing an answer (6 = all there). */
export function nextOpenStep(row) {
  if (!row || !row.goal) return 1;
  if (!row.field_id) return 2;
  if (!(row.roles || []).length) return 3;
  if (!row.years || !row.country) return 4;
  return 6;
}

/** The Auto Apply location list for these answers. No city = anywhere in the country. */
export function prefLocations({ country, cities = [], remote = true }) {
  const out = (cities || []).length ? [...cities] : [anywhereFor(country)];
  if (remote && !out.includes("Remote")) out.push("Remote");
  return out.slice(0, MAX_LOCATIONS);
}

const sameList = (a, b) => JSON.stringify([...(a || [])].map((x) => String(x).toLowerCase()).sort()) === JSON.stringify([...(b || [])].map((x) => String(x).toLowerCase()).sort());

/**
 * Copy the onboarding answers to where Auto Apply setup reads them. Never overwrites what the user entered elsewhere:
 * preferences are written only while empty or still equal to the earlier onboarding roles, answers only while empty.
 */
export async function prefill(db, userId, row, { previousRoles = [] } = {}) {
  if (!row || !(row.roles || []).length || !row.country) return;
  const { data: prof, error: pErr } = await db.from("aa_profiles").select("prefs, profile").eq("user_id", userId).maybeSingle();
  if (pErr) throw pErr;
  const saved = (prof && prof.prefs && typeof prof.prefs === "object") ? prof.prefs : {};
  const titles = Array.isArray(saved.titles) ? saved.titles : [];
  if (!titles.length || sameList(titles, previousRoles) || sameList(titles, row.roles)) {
    const prefs = { ...saved, titles: row.roles, locations: prefLocations(row), apply_country: row.country, min_score: saved.min_score ?? MIN_SCORE_DEFAULT };
    const { error } = await db.from("aa_profiles").upsert({ user_id: userId, prefs }, { onConflict: "user_id" });
    if (error) throw error;
  }

  const { data: have, error: aErr } = await db.from("aa_answers").select("question_key, answer").eq("user_id", userId)
    .in("question_key", ["fields.country", "facts.total_experience_years"]);
  if (aErr) throw aErr;
  const filled = new Set((have || []).filter((r) => String(r.answer || "").trim()).map((r) => r.question_key));
  const want = {};
  const country = countryNameFor(row.country, null);
  if (country) want["fields.country"] = country;
  // An exact number of years only from a fact: "0" was chosen, or the resume says so and agrees with the chosen band.
  if (row.years === "0") want["facts.total_experience_years"] = "0";
  else {
    const n = Number(prof && prof.profile && prof.profile.total_experience_years);
    const band = YEAR_BAND[row.years];
    if (band && Number.isFinite(n) && n >= band.min && n <= band.max) want["facts.total_experience_years"] = fmtNum(n, 1);
  }
  const rows = [];
  for (const [key, value] of Object.entries(want)) {
    if (filled.has(key)) continue;
    const r = checkAnswer(SCHEMA_BY_KEY.get(key), value);
    if (r.ok && r.value) rows.push({ user_id: userId, question_key: key, answer: r.value, source: "user" });
  }
  if (rows.length) {
    const { error } = await db.from("aa_answers").upsert(rows, { onConflict: "user_id,question_key" });
    if (error) throw error;
  }

  if (isCareerChange(row.roles, row.field_id)) return;    // the profile shows the current job, which we do not know
  const { data: site } = await db.from("profiles").select("position").eq("id", userId).maybeSingle();
  if (site && !String(site.position || "").trim()) await db.from("profiles").update({ position: row.roles[0] }).eq("id", userId);
}
