import test from "node:test";
import assert from "node:assert/strict";
import { companyTokens, mailMatchesCompany } from "../lib/autoapply/verifyAuto.js";

test("companyTokens drops generic words", () => {
  assert.deepEqual(companyTokens("Rubrik Job Board"), ["rubrik"]);
  assert.deepEqual(companyTokens("Certa"), ["certa"]);
});

test("mailMatchesCompany matches sender / subject / company only for that company", () => {
  assert.ok(mailMatchesCompany({ sender: "no-reply@lyzr.ai", subject: "Thanks for applying" }, "Lyzr"));
  assert.ok(mailMatchesCompany({ company: "CloudBees", subject: "Application received" }, "Cloudbees"));
  assert.ok(!mailMatchesCompany({ sender: "jobs@greenhouse.io", subject: "Thanks for applying to Rubrik" }, "Lyzr"));
  assert.ok(!mailMatchesCompany({ subject: "anything" }, ""));
});
