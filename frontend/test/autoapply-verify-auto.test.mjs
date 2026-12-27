import test from "node:test";
import assert from "node:assert/strict";
import { autoResolveVerify, companyTokens, mailConfirmsTask, mailMatchesCompany } from "../lib/autoapply/verifyAuto.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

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

test("mailMatchesCompany: whole words only, and the job platform's own address says nothing", () => {
  assert.ok(!mailMatchesCompany({ sender: "jobs@search.io", subject: "Research update" }, "Arc"));
  assert.ok(mailMatchesCompany({ sender: "jobs@arc.dev", subject: "Thanks" }, "Arc"));
  assert.ok(!mailMatchesCompany({ sender: "no-reply@greenhouse.io", subject: "Thanks for applying to Rubrik" }, "Greenhouse"));
});

test("a receipt of another job at the same company does not confirm this one", () => {
  const at = Date.parse("2026-12-01T00:00:00Z");
  const task = { title: "Data Engineer" };
  const rival = { title: "Backend Engineer", submitted_at: "2026-12-01T01:00:00Z" };
  const named = { id: 1, category: "received", subject: "We received your application for Backend Engineer" };
  const open = { id: 2, category: "received", subject: "Thanks for applying to Acme" };
  assert.equal(mailConfirmsTask([named], task, [rival], at), null);
  assert.equal(mailConfirmsTask([open], task, [rival], at), null);
  assert.equal(mailConfirmsTask([open], task, [], at), open);
  assert.ok(mailConfirmsTask([open, { ...open, id: 3 }], task, [rival], at));
  const mine = { id: 4, category: "received", subject: "Your application: Data Engineer" };
  assert.equal(mailConfirmsTask([named, mine], task, [rival], at), mine);
});

test("autoResolveVerify: one receipt settles one of two unsure applications", async () => {
  const now = new Date("2026-12-02T00:00:00Z"), created_at = "2026-12-01T12:00:00Z";
  const task = (id, title) => ({ id, user_id: "u", company: "Acme", title, status: "needs_you", batch_id: "b" });
  const item = (id) => ({ id: `i${id}`, user_id: "u", task_id: id, kind: "verify_submission", payload: { reason: "verify_submission" }, created_at });
  const db = createFakeDb({ aa_tasks: [task("t1", "Data Engineer"), task("t2", "Backend Engineer")], aa_needs_you: [item("t1"), item("t2")],
    aa_batches: [{ id: "b", user_id: "u", status: "running", credits_total: 25 }],
    aa_mail_events: [{ user_id: "u", category: "received", company: "Acme", subject: "Thanks for applying", sender: "no-reply@acme.com", received_at: "2026-12-01T12:30:00Z" }] });
  db.rpc = async (_n, a) => { const t = db.rows("aa_tasks").find((x) => x.id === (a.p_task || a.p_task_id)); if (t) Object.assign(t, { status: "applied", submitted_at: now.toISOString() }); return { data: { ok: true }, error: null }; };
  const out = await autoResolveVerify({ db, now });
  assert.deepEqual([out.checked, out.confirmed, out.waiting], [2, 1, 1]);
});
