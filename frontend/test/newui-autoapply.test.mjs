// The facts shown on the new Auto Apply page (src/newui/pages/autoapply/data.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as d from "../src/newui/pages/autoapply/data.js";

const NOW = new Date(2027, 0, 1, 18, 0).getTime();
const at = (h, days = 0) => new Date(2027, 0, 1 - days, h, 0).toISOString();
const batch = (more) => ({ id: "b", status: "running", credits_total: 10, credits_used: 2, rate_paise: 3000, rate_service_paise: 3000, purchased_at: at(9), ...more });
const task = (id, status, more) => ({ id, status, title: `Job ${id}`, company: `Co ${id}`, updated_at: at(10), ...more });

test("each application is in exactly one lane, and only helpers really at work count as filling", () => {
  const detail = { batch: batch(), counts: { applied: 1, skipped: 1, cancelled: 1 }, live: { buckets: { applying: 1, queued: 2, needs_you: 0 } }, tasks: [task(1, "applied"), task(2, "running", { updated_at: at(12) }), task(3, "running", { updated_at: at(8) }), task(4, "queued"), task(5, "skipped"), task(6, "cancelled")] };
  const l = d.lanes(detail);
  assert.deepEqual([l.wait, l.fill, l.sent, l.not].map((x) => x.map((t) => t.id)), [[3, 4], [2], [1], [5, 6]]);
  const n = d.tally(detail, l);
  assert.deepEqual(n, { wait: 2, fill: 1, sent: 1, not: 2 });
  assert.equal(d.toChoose(detail.batch, n), 6);
  assert.equal(d.toChoose({ ...detail.batch, cart_request: "x" }, n), 0);
});

test("jobs of a cart batch without an application yet are shown too, once", () => {
  const detail = { batch: batch({ cart_request: "x" }), counts: {}, tasks: [task(1, "applied")] };
  const jobs = [{ key: "a", task_id: 1, state: "applied", location: "Pune" }, { key: "b", state: "waiting", title: "B", company: "B" }, { key: "c", state: "not_sent", message: "Closed already.", title: "C", company: "C" }];
  const l = d.lanes(detail, jobs);
  assert.equal(l.sent.length, 1); assert.equal(l.sent[0].city, "Pune");
  assert.equal(l.wait[0].id, "job:b"); assert.equal(d.why(l.not[0]).text, "Closed already.");
});

test("cleared rows of an old batch still count", () => assert.deepEqual(d.tally({ counts: { applied: 8, failed: 2 }, tasks: [] }, { wait: [], fill: [], sent: [], not: [] }), { wait: 0, fill: 0, sent: 8, not: 2 }));

test("every reason is a sentence, the link is only offered with a web address", () => {
  assert.equal(d.why({ reason_code: "captcha", url: "https://x.test/1" }).fix.href, "https://x.test/1");
  assert.equal(d.why({ reason_code: "captcha", url: null }).fix, null);
  assert.equal(d.why({ reason_code: "something_new" }).text, "Something new.");
  assert.equal(d.why({}).text, "We could not send this one.");
  assert.equal(d.lanes({ batch: batch(), tasks: [task(1, "failed", { apply_url: "javascript:alert(1)" })] }).not[0].url, null);
});

test("wallet lines: one per batch and day, and they add up to the change of the balance", () => {
  const row = (id, kind, delta_paise, batch_id = null, created_at = at(10)) => ({ id, kind, delta_paise, batch_id, created_at });
  const list = d.statement([row(4, "capture", 0, "b"), row(3, "release", 3000, "b"), row(2, "hold", -9000, "b"), row(1, "topup", 50000, null, at(9, 1))], new Map([["b", "Batch 1"]]), NOW);
  assert.deepEqual(list.map((l) => [l.day, l.what, l.back, l.delta]), [["Today", "Batch 1", 3000, -6000], ["Yesterday", "Money added", 0, 50000]]);
  assert.equal(d.signed(-6000), "−₹60");
});

test("price is unknown when a batch has two prices or is an old pack", () => {
  assert.equal(d.priceOf(batch()), 3000);
  assert.equal(d.priceOf(batch({ rate_service_paise: 2000 })), null);
  assert.equal(d.priceOf(batch({ rate_paise: null })), null);
  assert.equal(d.canStop(batch({ rate_paise: null })), false);
});

test("set-up: what is ready, and the step that comes next", () => {
  const s = d.setup({ resume_path: "a.pdf", onboarding_done: true, readiness: { missing: [{ key: "resume" }] } }, { balance_paise: 9100, min_start_paise: 3000 }, 0);
  assert.deepEqual([s.ready, s.now, s.money], [3, 3, 3]);
  assert.equal(d.setup({}, null, 0).now, 0);
});

test("the headline says what the server says", () => {
  assert.equal(d.headline([batch({ live: { buckets: { applying: 2 } } })]).text, "Filling 2 now");
  assert.equal(d.headline([batch({ status: "waiting_funds" }), batch({ status: "paused" })]).text, "Wallet empty");
  assert.equal(d.headline([batch({ status: "completed" })]).text, "Nothing running");
});

test("history: search, filters and days", () => {
  const list = [task(1, "applied", { lane: "sent", submitted_at: at(10), city: "Pune" }), task(2, "failed", { lane: "not", updated_at: at(10, 1) })];
  assert.equal(d.search(list, { q: "co 1 pune" }).length, 1);
  assert.equal(d.search(list, { state: "not" })[0].id, 2);
  assert.deepEqual(d.byDay(list, NOW).map((g) => g.day), ["Today", "Yesterday"]);
});

test("the page never asks for an emailed code", () => {
  const dir = new URL("../src/newui/pages/autoapply/", import.meta.url);
  const all = [new URL("../AutoApply.jsx", dir), ...readdirSync(dir).map((f) => new URL(f, dir))].map((f) => readFileSync(f, "utf8")).join("\n");
  assert.doesNotMatch(all, /one-time-code|inputMode="numeric"|useNeedsYouReply|enter the code|type the code/i);
});
