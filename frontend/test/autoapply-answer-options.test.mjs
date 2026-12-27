/** "Your answers": a change is only ever one of the options the company's site offered. */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { checkChoice, controlType, createAutoApplyAnswersRouter, mergeAnswers } from "../routes/autoapplyAnswers.js";
import { setupValueFor } from "../lib/autoapply/siteOption.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";
import { checkKind, splitChoices } from "../lib/autoapply/answerTypes.js";
import { validateAnswer, learnedKey } from "../lib/autoapply/questions.js";

const row = (type, options, answer = "x") => mergeAnswers([{ task_id: "1", question_key: "q.0123456789abcdef", label: "Q", type, options, answer, created_at: "2026-12-01" }])[0];

test("the control follows the site's field", () => {
  assert.equal(controlType("select", ["A"]), "select");
  assert.equal(controlType("radio", ["A"]), "select");
  assert.equal(controlType("checkbox", ["A", "B"]), "multiselect");
  for (const t of ["select", "radio", "checkbox"]) assert.equal(controlType(t, []), "locked");
  assert.equal(controlType("number", []), "number");
  assert.equal(controlType("text", []), "text");
});

test("a dropdown takes its own options only; without a recorded list nothing can be typed", () => {
  const q = row("select", ["Yes", "No"]);
  assert.deepEqual(checkChoice(q, "yes"), { ok: true, value: "Yes" });
  assert.equal(checkChoice(q, "Maybe").ok, false);
  assert.equal(checkChoice(row("select", []), "Yes").ok, false);
});

test("tick boxes take several listed options, commas inside an option included", () => {
  const q = row("checkbox", ["Bengaluru, India", "Pune", "India"]);
  assert.deepEqual(checkChoice(q, ["Bengaluru, India", "Pune"]), { ok: true, value: "Bengaluru, India,Pune" });
  assert.deepEqual(splitChoices("Bengaluru, India,Pune", q.options), ["Bengaluru, India", "Pune"]);
  assert.equal(checkChoice(q, ["Pune", "Delhi"]).ok, false);
  assert.equal(checkChoice(q, []).ok, false);
  assert.equal(checkKind("multiselect", "Bengaluru, India,Pune", { options: q.options.map((o) => ({ value: o, label: o })) }).value, "Bengaluru, India,Pune");
});

test("options saved with an answer keep their full text and length", () => {
  const options = Array.from({ length: 250 }, (_, i) => `Option ${i} ${"x".repeat(150)}`);
  assert.equal(validateAnswer(learnedKey("Q"), options[240], { kind: "select", options }).value, options[240]);
});

test("a site's own option maps to the Setup value it means, or to none", () => {
  for (const [key, text, want] of [
    ["facts.gender", "Man", "male"], ["facts.gender", "Woman", "female"], ["facts.gender", "Female", "female"], ["facts.gender", "I don't wish to answer", "decline"],
    ["facts.gender", "Transgender", null], ["facts.veteran", "I am not a protected veteran", "no"], ["facts.veteran", "I am a veteran, but not a protected veteran", null],
    ["facts.veteran", "I identify as one or more of the classifications of a protected veteran", "yes"], ["facts.veteran", "I decline to self-identify", "decline"],
    ["facts.disability", "No, I do not have a disability and have not had one in the past", "no"], ["facts.disability", "Yes, I have a disability, or have had one in the past", "yes"],
    ["facts.disability", "I do not want to answer", "decline"], ["facts.ethnicity", "White (Not Hispanic or Latino)", "white"], ["facts.ethnicity", "Asian (Not Hispanic or Latino)", "asian"],
    ["facts.ethnicity", "Not Hispanic or Latino", null], ["facts.background_check", "Yes, I consent", "yes"], ["facts.background_check", "Not sure", null],
    ["facts.notice_period_days", "30 days", "30"], ["facts.notice_period_days", "0-15 days", null], ["fields.city", "Other", "Other"], ["fields.city", "Not in the list", null], ["fields.school", "Other", null],
  ]) {
    assert.equal(setupValueFor(key, text), want, `${key}: ${text}`);
    if (want !== null) assert.equal(validateAnswer(key, want).ok, true);
  }
});

test("PUT /batches/:id/answers: a standard question takes the site's option, Setup never gets one it cannot show", async (t) => {
  const task = (question_key, label, options) => ({ user_id: "u", batch_id: "b", task_id: "t", question_key, label, type: "select", options, answer: options[0], created_at: "2026-12-01" });
  const db = createFakeDb({ aa_tasks: [{ id: "t", user_id: "u", batch_id: "b", company: "Acme", title: "Engineer" }],
    aa_task_answers: [task("facts.gender", "Gender", ["Woman", "Man", "Agender"])] });
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { id: "u" }; next(); }, createAutoApplyAnswersRouter({ db, ownBatch: async () => ({ id: "b", status: "running" }), writeLimiter: (_q, _s, n) => n() }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/batches/b/answers`;
  const put = async (answer) => { const r = await fetch(`${url}/facts.gender`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer }) }); return [r.status, (await r.json()).answer]; };
  const stored = () => Object.fromEntries(db.rows("aa_answers").map((r) => [r.question_key, r.answer]));
  assert.deepEqual(await put("Man"), [200, "Man"]);
  assert.deepEqual(stored(), { "facts.gender": "male", [learnedKey("Gender")]: "Man" });
  assert.deepEqual(await put("Agender"), [200, "Agender"]);
  assert.deepEqual(stored(), { "facts.gender": "male", [learnedKey("Gender")]: "Agender" });
  assert.equal((await put("Something else"))[0], 400);
  assert.equal((await (await fetch(url)).json()).questions[0].saved, "Agender");
});
