/**
 * Onboarding API (/api/onboarding): the switch, every step, resume, pre-fill, field questions.
 * In-memory Supabase, nothing leaves the process. Run: npm run test:autoapply
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createOnboardingRouter } from "../routes/onboarding.js";
import { allRolesOn } from "../lib/autoapply/allRoles.js";
import { FIELDS, cleanRole, isCareerChange, isTechRole, wantedField } from "../lib/autoapply/roleCatalog.js";
import { experienceFor, nextOpenStep, prefLocations, validateStep } from "../lib/autoapply/onboardingData.js";
import { FIELD_QUESTIONS, checkFieldAnswer, fieldQuestionsFor } from "../lib/autoapply/fieldQuestions.js";
import { validatePrefsInput } from "../lib/autoapply/setupOptions.js";
import { classifyRoute } from "../lib/seoHead.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const ON = { ALL_ROLES_ENABLED: "1" };
const servers = [];
after(() => servers.forEach((s) => s.close()));

async function app({ env = ON, db = createFakeDb() } = {}) {
  const user = (req) => { const id = (req.headers.authorization || "").slice(7); return id ? { id, email: `${id}@test.example` } : null; };
  const a = express();
  a.use("/api/onboarding", createOnboardingRouter({
    db, env, limiter: (q, s, n) => n(),
    authenticate: (req, res, next) => { req.user = user(req); return req.user ? next() : res.status(401).json({ error: { code: "unauthorized" } }); },
    maybeAuth: (req, res, next) => { req.user = user(req); next(); },
  }));
  const server = await new Promise((r) => { const s = a.listen(0, "127.0.0.1", () => r(s)); });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}/api/onboarding`;
  const call = async (method, path, body, uid = "u1") => {
    const r = await fetch(base + path, { method, headers: { ...(uid ? { authorization: `Bearer ${uid}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  return { call, db };
}
const STEPS = [
  { step: 1, goal: "apply" }, { step: 2, field_id: "finance" }, { step: 3, roles: ["Accountant", "Fund account"] },
  { step: 4, years: "3-5", country: "IN", cities: ["Mumbai", "Pune"], remote: true }, { step: 5 },
];

test("switch: off by default, on for everybody, or only for the test list", () => {
  const u = { email: "A@x.io" };
  assert.equal(allRolesOn(u, {}), false);
  assert.equal(allRolesOn(u, { ALL_ROLES_ENABLED: "true" }), false);
  assert.equal(allRolesOn(u, { ALL_ROLES_EMAILS: "a@x.io" }), false);
  assert.equal(allRolesOn(u, ON), true);
  assert.equal(allRolesOn(null, ON), true);
  const env = { ...ON, ALL_ROLES_EMAILS: "a@x.io, b@x.io" };
  assert.equal(allRolesOn(u, env), true);
  assert.equal(allRolesOn({ email: "c@x.io" }, env), false);
  assert.equal(allRolesOn(null, env), false);
});

test("switch off: GET says so and every other route is not there, nothing is written", async () => {
  const { call, db } = await app({ env: {} });
  assert.deepEqual((await call("GET", "/")).body, { enabled: false });
  for (const [m, p] of [["PUT", "/"], ["POST", "/complete"], ["POST", "/skip"], ["POST", "/experience"], ["GET", "/matches"], ["GET", "/questions"], ["PUT", "/questions"]]) {
    assert.equal((await call(m, p, m === "GET" ? undefined : {})).status, 404, `${m} ${p}`);
  }
  assert.equal(db.rows("user_onboarding").length, 0);
});

test("skip: remembered, keeps the answers, and finishing later ends it", async () => {
  const { call } = await app();
  await call("PUT", "/", STEPS[0]);
  let r = await call("POST", "/skip");
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.skipped, r.body.finished, r.body.row.goal], [true, false, "apply"]);
  for (const s of STEPS.slice(1)) await call("PUT", "/", s);
  r = await call("POST", "/complete");
  assert.deepEqual([r.body.skipped, r.body.finished], [false, true]);
  assert.equal((await call("POST", "/skip")).body.skipped, false);
  assert.equal((await call("POST", "/skip", undefined, "u2")).body.skipped, true);
});

test("signed out: GET works, writes need an account", async () => {
  const { call } = await app();
  assert.equal((await call("GET", "/", undefined, null)).body.enabled, true);
  assert.equal((await call("PUT", "/", { step: 1, goal: "apply" }, null)).status, 401);
});

test("table missing: the site stays as before and writes say not ready", async () => {
  const db = createFakeDb();
  const real = db.from.bind(db);
  const gone = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.user_onboarding' in the schema cache" } };
  const chain = new Proxy({}, { get: (_, k) => (k === "then" ? (f) => Promise.resolve(gone).then(f) : ["maybeSingle", "single"].includes(k) ? async () => gone : () => chain) });
  db.from = (t) => (t === "user_onboarding" ? chain : real(t));
  const { call } = await app({ db });
  assert.deepEqual((await call("GET", "/")).body, { enabled: false });
  assert.equal((await call("PUT", "/", { step: 1, goal: "apply" })).status, 503);
});

test("each step saves, a refresh continues at the next open step, going back never loses later answers", async () => {
  const { call } = await app();
  for (let i = 0; i < 4; i++) {
    const r = await call("PUT", "/", STEPS[i]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const { row } = (await call("GET", "/")).body;
    assert.equal(row.step, i + 2);
    assert.equal(nextOpenStep(row), i === 3 ? 6 : i + 2);
  }
  await call("PUT", "/", { step: 1, goal: "apply" });
  const { row, finished } = (await call("GET", "/")).body;
  assert.equal(row.step, 5);
  assert.deepEqual(row.roles, ["Accountant", "Fund account"]);
  assert.deepEqual(row.cities, ["Mumbai", "Pune"]);
  assert.equal(finished, false);
});

test("validation: bad values are refused with the field's own message", async () => {
  const { call } = await app();
  for (const [body, field] of [
    [{ step: 1, goal: "x" }, "goal"], [{ step: 2, field_id: "nope" }, "field_id"], [{ step: 3, roles: [] }, "roles"],
    [{ step: 3, roles: ["a", "b"] }, "roles"], [{ step: 3, roles: ["One Role", "Two Role", "Three Role", "Four Role", "Five Role", "Six Role"] }, "roles"],
    [{ step: 3, roles: ["<script>alert(1)</script>"] }, "roles"], [{ step: 4, years: "3-5", country: "XX" }, "country"], [{ step: 4, years: "9", country: "IN" }, "years"],
    [{ step: 4, years: "0", country: "IN", cities: ["12345"] }, "cities"], [{ step: 9 }, "step"],
  ]) {
    const r = await call("PUT", "/", body);
    assert.equal(r.status, 400);
    assert.ok(r.body.error.fields[field], `${JSON.stringify(body)} -> ${JSON.stringify(r.body)}`);
  }
});

test("nobody is stuck because a role is missing: any typed role is kept, catalogue roles get their own spelling", () => {
  assert.deepEqual(cleanRole("  fund   account "), { ok: true, value: "fund account" });
  assert.equal(cleanRole("accountant").value, "Accountant");
  assert.ok(cleanRole("Zookeeper").ok);
  assert.ok(cleanRole("C++ Developer").ok);
  assert.ok(cleanRole("लेखाकार").ok);
  for (const f of FIELDS) for (const r of f.roles) assert.ok(cleanRole(r).ok, r);
  // and such a role survives the existing setup page's own validation
  const saved = { titles: ["fund account"], locations: ["Mumbai"] };
  const v = validatePrefsInput({ ...saved, apply_country: "IN", min_score: 20 }, { saved });
  assert.equal(v.errors && v.errors.titles, undefined);
  const w = validatePrefsInput({ ...saved, apply_country: "IN", min_score: 20 }, {});
  assert.ok(w.errors.titles);
});

test("experience: tech fields and interview preparation stay on the current site", () => {
  assert.equal(experienceFor({ goal: "apply", field_id: "software" }), "tech");
  assert.equal(experienceFor({ goal: "apply", field_id: "finance" }), "all");
  assert.equal(experienceFor({ goal: "both", field_id: "finance" }), "tech");
  assert.equal(experienceFor({ goal: "prepare", field_id: "hr" }), "tech");
  for (const f of FIELDS) assert.equal(experienceFor({ goal: "apply", field_id: f.id }), f.tech ? "tech" : "all");
});

test("career change: the roles wanted decide, not the current job", () => {
  const e = (goal, field_id, ...roles) => experienceFor({ goal, field_id, roles });
  assert.equal(e("apply", "software", "HR Executive"), "all");
  assert.equal(e("apply", "software", "HR role"), "all", "typed");
  assert.equal(e("both", "software", "HR Executive"), "all");
  assert.equal(e("apply", "software", "Backend Engineer", "HR Executive"), "all");
  assert.equal(e("apply", "hr", "Software Engineer"), "tech");
  assert.equal(e("apply", "security", "Backend Engineer"), "tech");
  assert.equal(e("prepare", "software", "HR Executive"), "tech");
  assert.equal(e("apply", "software", "Zorbist"), "tech", "unknown role: the current field");
  assert.equal(e("apply", "finance", "Zorbist"), "all");
  assert.equal(e("apply", "data_ai", "Data Entry Operator"), "all");
  for (const f of FIELDS) for (const r of f.roles) assert.equal(isTechRole(r) !== null, true, r);
  assert.equal(wantedField(["HR Executive"], "software"), "hr");
  assert.equal(wantedField([], "software"), "software");
  assert.equal(isCareerChange(["HR Executive"], "software"), true);
  assert.equal(isCareerChange(["Data Analyst"], "software"), false, "neighbouring field");
  assert.equal(isCareerChange(["Accountant"], "finance"), false);
});

test("career change end to end: a software engineer who wants HR gets Auto Apply, HR questions and no wrong profile title", async () => {
  const { call, db } = await app({ db: createFakeDb({ profiles: [{ id: "u1", position: "" }] }) });
  for (const s of [{ step: 1, goal: "apply" }, { step: 2, field_id: "software" }, { step: 3, roles: ["HR Executive", "Recruiter"] }, { step: 4, years: "6-9", country: "IN" }]) await call("PUT", "/", s);
  const done = await call("POST", "/complete");
  assert.equal(done.body.experience, "all");
  assert.deepEqual(db.rows("aa_profiles")[0].prefs.titles, ["HR Executive", "Recruiter"]);
  assert.equal(db.rows("profiles")[0].position, "");
  assert.ok((await call("GET", "/questions")).body.questions.some((q) => q.key === "facts.tools"));
  // a view chosen by hand stays while the answers still mean the same, and follows them once they do not
  await call("POST", "/experience", { experience: "tech" });
  assert.equal((await call("PUT", "/", { step: 3, roles: ["HR Manager"] })).body.experience, "tech");
  assert.equal((await call("PUT", "/", { step: 3, roles: ["Software Engineer"] })).body.experience, "tech");
  assert.equal((await call("PUT", "/", { step: 3, roles: ["Accountant"] })).body.experience, "all");
});

test("complete: refused while a step is open, then fills Auto Apply setup without overwriting it", async () => {
  const { call, db } = await app({ db: createFakeDb({ profiles: [{ id: "u1", position: "" }] }) });
  const early = await call("POST", "/complete");
  assert.equal(early.status, 409);
  assert.equal(early.body.error.step, 1);
  for (const s of STEPS) await call("PUT", "/", s);
  const r = await call("POST", "/complete");
  assert.equal(r.status, 200);
  assert.equal(r.body.finished, true);
  assert.equal(r.body.experience, "all");
  const p = db.rows("aa_profiles")[0];
  assert.deepEqual(p.prefs.titles, ["Accountant", "Fund account"]);
  assert.deepEqual(p.prefs.locations, ["Mumbai", "Pune", "Remote"]);
  assert.equal(p.prefs.apply_country, "IN");
  assert.equal(db.rows("profiles")[0].position, "Accountant");
  // "3-5 years" is a range: an exact number is never invented
  assert.equal(db.rows("aa_answers").some((a) => a.question_key === "facts.total_experience_years"), false);
  assert.equal(db.rows("aa_answers").find((a) => a.question_key === "fields.country").answer, "India");

  // roles changed later follow; titles the user chose in setup do not
  await call("PUT", "/", { step: 3, roles: ["Auditor"] });
  assert.deepEqual(db.rows("aa_profiles")[0].prefs.titles, ["Auditor"]);
  await db.from("aa_profiles").update({ prefs: { ...p.prefs, titles: ["Cost Accountant"] } }).eq("user_id", "u1");
  await call("PUT", "/", { step: 3, roles: ["Bookkeeper"] });
  assert.deepEqual(db.rows("aa_profiles")[0].prefs.titles, ["Cost Accountant"]);
});

test("the experience can be switched only after setup", async () => {
  const { call } = await app();
  assert.equal((await call("POST", "/experience", { experience: "all" })).status, 409);
  for (const s of STEPS) await call("PUT", "/", s);
  await call("POST", "/complete");
  assert.equal((await call("POST", "/experience", { experience: "tech" })).body.experience, "tech");
  assert.equal((await call("POST", "/experience", { experience: "x" })).status, 400);
});

test("users never see each other's answers", async () => {
  const { call } = await app();
  await call("PUT", "/", STEPS[0], "u1");
  assert.equal((await call("GET", "/", undefined, "u2")).body.row, null);
});

test("matches: real counts only, unknown stays unknown", async () => {
  const { call } = await app({ db: createFakeDb({ aa_role_counts: [{ role: "Accountant", country: "IN", n: 120, updated_at: "2026-01-02" }, { role: "Accountant", country: "US", n: 9 }] }) });
  assert.equal((await call("GET", "/matches")).body.total, null);
  for (const s of STEPS) await call("PUT", "/", s);
  const m = (await call("GET", "/matches")).body;
  assert.equal(m.total, 120);
  assert.deepEqual(m.roles, [{ role: "Accountant", n: 120 }, { role: "Fund account", n: null }]);
});

test("field questions: only the user's field, tech fields get none of the non-tech ones", async () => {
  const keys = (field, years) => fieldQuestionsFor({ field, years }).map((q) => q.key);
  const f = (id) => { const x = FIELDS.find((y) => y.id === id); return { id, tech: x.tech }; };
  assert.deepEqual(keys(f("software"), "3-5"), []);
  assert.deepEqual(keys(f("software"), "10+"), ["facts.team_size"]);
  assert.ok(keys(f("finance"), "0").includes("facts.licences"));
  assert.ok(!keys(f("marketing"), "0").includes("facts.licences"));
  assert.ok(keys(f("sales"), "0").includes("facts.driving_licence"));
  for (const x of FIELDS) assert.ok(keys(f(x.id), "0").length <= 8, x.id);
  const q = FIELD_QUESTIONS.find((y) => y.key === "facts.licences");
  assert.equal(checkFieldAnswer(q, "CPA, cpa ,  ACCA").value, "CPA, ACCA");

  const { call, db } = await app();
  for (const s of STEPS) await call("PUT", "/", s);
  assert.equal((await call("PUT", "/questions", { answers: { "facts.driving_licence": "yes" } })).status, 400);
  const ok = await call("PUT", "/questions", { answers: { "facts.licences": "Chartered Accountant" } });
  assert.equal(ok.body.answers["facts.licences"], "Chartered Accountant");
  await call("PUT", "/questions", { answers: { "facts.licences": "" } });
  assert.equal(db.rows("aa_answers").some((a) => a.question_key === "facts.licences"), false);
});

test("locations: no city means the whole country; one step reads only its own fields", () => {
  assert.deepEqual(prefLocations({ country: "IN", cities: [], remote: false }), ["Pan India"]);
  assert.deepEqual(validateStep(1, { step: 1, goal: "apply", completed_at: "x", experience: "all" }).patch, { goal: "apply" });
});

test("private pages are not indexed", () => {
  for (const p of ["/welcome", "/welcome/roles", "/apply", "/apply/wallet", "/preview/landing"]) assert.match(JSON.stringify(classifyRoute(p)), /noindex|private/i, p);
});
