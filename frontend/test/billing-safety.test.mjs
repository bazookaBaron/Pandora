// Replacing, stopping and recovering subscriptions (lib/subscriptionSwitch.js). Offline: fake Razorpay and database.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkBeforeReplacing, loadSubscription, recoverPaidSubscription, stopRenewal, withUserLock } from "../lib/subscriptionSwitch.js";
import { cancelSubscription, planFromRazorpayPlanId } from "../services/razorpay.js";
import { effectivePlanFromRow } from "../lib/entitlements.js";

const DAY = 86400000;
const inDays = (n) => new Date(Date.now() + n * DAY).toISOString();
const UID = "11111111-1111-4111-8111-111111111111";
const quiet = (t) => { const logs = []; t.mock.method(console, "error", (...a) => logs.push(a.join(" "))); return logs; };

/** Fake Razorpay: `subs` = id -> subscription; cancelError = a refusal that leaves the subscription as it is. */
function fakeRz(subs = {}, { cancelError = null } = {}) {
  const cancels = [];
  return {
    cancels,
    fetchSubscription: async (id) => subs[id] || null,
    cancelSubscription: async (id, atEnd) => {
      cancels.push([id, atEnd]);
      if (cancelError) throw Object.assign(new Error(cancelError), { status: 502 });
      if (!atEnd) subs[id].status = "cancelled";
    },
  };
}
function fakeDb({ row = null, readError = null, upsertError = null } = {}) {
  const saved = [];
  const q = { select: () => q, eq: () => q, maybeSingle: async () => (readError ? { data: null, error: readError } : { data: row, error: null }) };
  return { saved, from: () => ({ ...q, upsert: async (r) => { if (upsertError) return { error: upsertError }; saved.push(r); return { error: null }; } }) };
}
const row = (o = {}) => ({ user_id: UID, plan: "pro", provider: "razorpay", provider_subscription_id: "sub_A", status: "active", current_period_end: inDays(10), grace_until: null, admin_grant: false, ...o });

test("a failed read throws instead of looking like 'no subscription'", async () => {
  await assert.rejects(loadSubscription(fakeDb({ readError: new Error("db down") }), "user_id", UID), /db down/);
  assert.equal(await loadSubscription(fakeDb(), "user_id", UID), null);
});

test("active, grace and admin-grant plans are never replaced and nothing is cancelled", async () => {
  for (const r of [
    row(),
    row({ status: "past_due", current_period_end: inDays(-1), grace_until: inDays(2) }),
    row({ admin_grant: true, current_period_end: null, provider: "manual", provider_subscription_id: null }),
    row({ status: "active", cancel_at_period_end: true }),
  ]) {
    const rz = fakeRz({ sub_A: { id: "sub_A", status: "active" } });
    const c = await checkBeforeReplacing(r, rz);
    assert.equal(c.error, "already_subscribed");
    assert.equal(c.status, 409);
    assert.deepEqual(rz.cancels, []);
  }
});

test("a halted, past-grace or other unpaid subscription is cancelled now, before it is replaced", async () => {
  for (const [r, status] of [
    [row({ status: "halted" }), "halted"],
    [row({ status: "past_due", current_period_end: inDays(-9), grace_until: inDays(-6) }), "pending"],
    [row({ status: "created", current_period_end: null }), "created"],
  ]) {
    const rz = fakeRz({ sub_A: { id: "sub_A", status, plan_id: "plan_other" } });
    assert.deepEqual(await checkBeforeReplacing(r, rz, { reusePlanId: "plan_pm" }), { ok: true });
    assert.deepEqual(rz.cancels, [["sub_A", false]]);
  }
});

test("Razorpay unreachable or refusing to cancel: retryable error, not an overwrite", async () => {
  const halted = row({ status: "halted" });
  for (const rz of [fakeRz({}), fakeRz({ sub_A: { id: "sub_A", status: "halted" } }, { cancelError: "Could not cancel the subscription." })]) {
    const c = await checkBeforeReplacing(halted, rz);
    assert.equal(c.ok, false);
    assert.equal(c.status, 503);
    assert.equal(c.retryable, true);
  }
});

test("already ended at Razorpay: free to replace; same unpaid plan: opened again; being paid: refused", async () => {
  const created = row({ status: "created", current_period_end: null });
  const ended = fakeRz({ sub_A: { id: "sub_A", status: "expired" } });
  assert.deepEqual(await checkBeforeReplacing(created, ended), { ok: true });
  const open = { id: "sub_A", status: "created", plan_id: "plan_pm" };
  assert.equal((await checkBeforeReplacing(created, fakeRz({ sub_A: open }), { reusePlanId: "plan_pm" })).reuse, open);
  for (const status of ["authenticated", "active"]) {
    const rz = fakeRz({ sub_A: { id: "sub_A", status } });
    assert.equal((await checkBeforeReplacing(created, rz)).error, "subscription_processing");
    assert.deepEqual(rz.cancels, []);
  }
  assert.deepEqual(await checkBeforeReplacing(null, fakeRz()), { ok: true });
  assert.deepEqual(await checkBeforeReplacing(row({ provider: "coupon", provider_subscription_id: "coupon_1", current_period_end: inDays(-1) }), fakeRz()), { ok: true });
});

test("stopRenewal: cycle end while running, at once when halted, error when Razorpay refuses", async () => {
  const active = fakeRz({ sub_A: { status: "active" } });
  await stopRenewal("sub_A", active);
  assert.deepEqual(active.cancels, [["sub_A", true]]);
  const halted = fakeRz({ sub_A: { status: "halted" } });
  await stopRenewal("sub_A", halted);
  assert.deepEqual(halted.cancels, [["sub_A", false]]);
  const gone = fakeRz({ sub_A: { status: "completed" } });
  await stopRenewal("sub_A", gone);
  assert.deepEqual(gone.cancels, []);
  await assert.rejects(stopRenewal("sub_A", fakeRz({ sub_A: { status: "active" } }, { cancelError: "no" })));
});

test("cancelSubscription trusts Razorpay's record, not words in the error text", async (t) => {
  quiet(t);
  const api = (status) => ({ subscriptions: {
    cancel: async () => { throw { error: { description: "Subscription cannot be cancelled since no billing cycle is going on" } }; },
    fetch: async () => { if (!status) throw new Error("offline"); return { id: "sub_A", status }; },
  } });
  await assert.rejects(cancelSubscription("sub_A", true, { api: api("active") }), (e) => e.status === 502 && e.message !== "already_cancelled");
  await assert.rejects(cancelSubscription("sub_A", true, { api: api(null) }), (e) => e.status === 502);
  await assert.rejects(cancelSubscription("sub_A", true, { api: api("cancelled") }), (e) => e.status === 409 && e.message === "already_cancelled");
});

test("calls for one user run one after another, also after a failure", async () => {
  const log = [];
  const job = (n, fail) => withUserLock("u", async () => { log.push(`+${n}`); await new Promise((r) => setTimeout(r, 5)); log.push(`-${n}`); if (fail) throw new Error("x"); return n; });
  const [a, b] = await Promise.allSettled([job(1, true), job(2)]);
  assert.equal(a.status, "rejected"); assert.equal(b.value, 2);
  assert.deepEqual(log, ["+1", "-1", "+2", "-2"]);
});

const ENV = { RAZORPAY_PLAN_PRO_MONTHLY: "plan_pm" };
const paid = (o = {}) => ({ id: "sub_B", status: "active", plan_id: "plan_pm", current_end: Math.floor(Date.now() / 1000) + 30 * 86400, notes: { user_id: UID }, ...o });
const recover = (db, rz, o = {}) => recoverPaidSubscription({
  db, rz, subId: "sub_B", event: "subscription.charged", payment: { id: "pay_1", amount: 19900, currency: "INR" }, eventCreatedMs: Date.now(),
  resolvePlan: (id) => planFromRazorpayPlanId(id, ENV), ...o,
});

test("paid event with no row: access is restored on the user's row, with an alert and an audit row", async (t) => {
  const logs = quiet(t);
  const db = fakeDb({ row: row({ status: "created", current_period_end: null }) });
  const rz = fakeRz({ sub_A: { id: "sub_A", status: "created" }, sub_B: paid() });
  const r = await recover(db, rz);
  assert.equal(r.recovered, true);
  assert.equal(r.audit.payment_id, "pay_1");
  assert.deepEqual(rz.cancels, [["sub_A", false]]);
  assert.equal(db.saved.length, 1);
  assert.equal(db.saved[0].user_id, UID);
  assert.equal(db.saved[0].provider_subscription_id, "sub_B");
  assert.equal(effectivePlanFromRow(db.saved[0]), "pro");
  assert.match(logs.join("\n"), /ALERT/);
});

test("paid event with no row: only an alert when recovering is not safe", async (t) => {
  const logs = quiet(t);
  const cases = [
    [fakeDb({ row: row() }), { sub_B: paid() }], // has another working plan
    [fakeDb({ row: row({ admin_grant: true, current_period_end: null }) }), { sub_B: paid() }],
    [fakeDb({ row: row({ status: "created", current_period_end: null }) }), { sub_A: { id: "sub_A", status: "authenticated" }, sub_B: paid() }],
    [fakeDb(), { sub_B: paid({ notes: {} }) }],
    [fakeDb(), { sub_B: paid({ status: "cancelled" }) }],
    [fakeDb(), { sub_B: paid({ plan_id: "plan_x" }) }],
    [fakeDb({ upsertError: { code: "23503" } }), { sub_B: paid() }], // account deleted
  ];
  for (const [db, subs] of cases) {
    const before = logs.length;
    const rz = fakeRz(subs);
    assert.equal((await recover(db, rz)).recovered, false);
    assert.equal(db.saved.length, 0);
    assert.deepEqual(rz.cancels, []);
    assert.ok(logs.slice(before).some((l) => /ALERT/.test(l)));
  }
});

test("paid event with no row: database or Razorpay down throws, so the webhook is sent again", async (t) => {
  quiet(t);
  await assert.rejects(recover(fakeDb(), fakeRz({})));
  await assert.rejects(recover(fakeDb({ readError: new Error("db down") }), fakeRz({ sub_B: paid() })), /db down/);
  await assert.rejects(recover(fakeDb({ row: row({ status: "halted" }) }), fakeRz({ sub_B: paid() })));
});

test("server.js reads subscriptions only through loadSubscription, and checks before every replacement", () => {
  const src = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from\("subscriptions"\)\s*\.select/);
  const parts = src.split(/from\("subscriptions"\)\.upsert/);
  assert.equal(parts.length, 4); // coupon, create, legacy order
  for (const before of parts.slice(0, -1)) assert.match(before.slice(-6500), /checkBeforeReplacing\(/);
});
