/** "Your answers": a change is only ever one of the options the company's site offered. */
import test from "node:test";
import assert from "node:assert/strict";
import { checkChoice, controlType, mergeAnswers } from "../routes/autoapplyAnswers.js";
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
