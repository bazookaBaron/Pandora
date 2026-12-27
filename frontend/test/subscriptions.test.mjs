import test from "node:test";
import assert from "node:assert/strict";
import { reduceSubscriptionEvent, GRACE_MS } from "../lib/subscriptionEvents.js";
import { priceInrPaise } from "../config/tiers.js";
import { effectivePlanFromRow, planAtLeast, subscriptionView, withPaidPrice } from "../lib/entitlements.js";
import { assertShownPrice, createPlanPrices, legacyPlanIds, planId, planFromRazorpayPlanId, subscriptionsConfigured, subscriptionsEnabled } from "../services/razorpay.js";
import { trustProxyHops, shouldRedetectCountry, countryFromHeaders } from "../lib/geo.js";

const NOW = Date.parse("2026-06-15T00:00:00Z");
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
const ENV = {
  RAZORPAY_KEY_ID: "k",
  RAZORPAY_KEY_SECRET: "s",
  RAZORPAY_SUBSCRIPTIONS_ENABLED: "true",
  RAZORPAY_PLAN_PRO_MONTHLY: "plan_pm",
  RAZORPAY_PLAN_PRO_YEARLY: "plan_py",
  RAZORPAY_PLAN_MAX_MONTHLY: "plan_mm",
  RAZORPAY_PLAN_MAX_YEARLY: "plan_my",
  RAZORPAY_PLAN_PRO_MONTHLY_USD: "plan_pm_usd",
};
const resolvePlan = (id) => planFromRazorpayPlanId(id, ENV);
const row = (o = {}) => ({
  user_id: "u1",
  plan: "pro",
  status: "active",
  provider: "razorpay",
  provider_subscription_id: "sub_B",
  billing_period: "monthly",
  current_period_end: "2026-06-20T00:00:00Z",
  last_event_at: null,
  ...o,
});
const run = (event, o) => reduceSubscriptionEvent({ event, now: NOW, resolvePlan, subscriptionId: "sub_B", ...o });

test("stale event for an OLD subscription never touches the row of a newer one", () => {
  const r = run("subscription.cancelled", { subscriptionId: "sub_A", entity: { id: "sub_A", status: "cancelled" }, stored: row() });
  assert.deepEqual(r, { action: "ignore", reason: "subscription_mismatch" });
  assert.equal(run("subscription.halted", { subscriptionId: "sub_A", entity: { id: "sub_A" }, stored: row() }).action, "ignore");
  assert.equal(run("payment.failed", { subscriptionId: "sub_A", payment: { id: "pay_1" }, stored: row() }).action, "ignore");
});
test("no stored row -> ignored", () => {
  assert.equal(run("subscription.charged", { entity: { id: "sub_B" }, stored: null }).reason, "no_matching_row");
});
test("older-than-last event is ignored (out of order)", () => {
  const r = run("subscription.halted", {
    entity: { id: "sub_B" },
    stored: row({ last_event_at: "2026-06-14T12:00:00Z" }),
    eventCreatedMs: Date.parse("2026-06-14T00:00:00Z"),
  });
  assert.equal(r.reason, "stale_event");
});
test("a charge that arrives after the browser verify leaves the row alone but is still audited", () => {
  const r = run("subscription.charged", {
    entity: { id: "sub_B", plan_id: "plan_pm", current_end: sec("2026-07-15T00:00:00Z") },
    payment: { id: "pay_9", order_id: "order_9", amount: 19900, currency: "INR" },
    stored: row({ last_event_at: "2026-06-14T12:00:00Z" }),
    eventCreatedMs: Date.parse("2026-06-14T11:59:50Z"),
  });
  assert.equal(r.action, "ignore");
  assert.equal(r.reason, "stale_event");
  assert.deepEqual(r.audit, {
    payment_id: "pay_9", order_id: "order_9", user_id: "u1", plan: "pro", billing_period: "monthly",
    amount: 19900, currency: "INR", source: "webhook", period_end: "2026-07-15T00:00:00.000Z",
  });
});

test("activated: active, plan/period/currency from plan id, period end from current_end", () => {
  const r = run("subscription.activated", {
    stored: row({ plan: "pro", status: "created", current_period_end: null }),
    entity: { id: "sub_B", plan_id: "plan_my", customer_id: "cust_1", current_end: sec("2026-07-15T00:00:00Z") },
  });
  assert.equal(r.action, "patch");
  assert.equal(r.patch.status, "active");
  assert.equal(r.patch.plan, "max");
  assert.equal(r.patch.billing_period, "yearly");
  assert.equal(r.patch.currency, "INR");
  assert.equal(r.patch.current_period_end, "2026-07-15T00:00:00.000Z");
  assert.equal(r.patch.grace_until, null);
  assert.equal(r.patch.cancel_at_period_end, false);
});
test("USD plan ids resolve to USD", () => {
  assert.deepEqual(resolvePlan("plan_pm_usd"), { plan: "pro", period: "monthly", currency: "USD" });
});

test("charged: extends current_period_end from current_end, clears grace, writes audit row", () => {
  const r = run("subscription.charged", {
    stored: row({ status: "past_due", grace_until: "2026-06-16T00:00:00Z" }),
    entity: { id: "sub_B", plan_id: "plan_pm", current_end: sec("2026-07-20T00:00:00Z") },
    payment: { id: "pay_9", order_id: "order_9", amount: 19900, currency: "INR" },
  });
  assert.equal(r.patch.status, "active");
  assert.equal(r.patch.current_period_end, "2026-07-20T00:00:00.000Z");
  assert.equal(r.patch.grace_until, null);
  assert.deepEqual(
    { id: r.audit.payment_id, order: r.audit.order_id, amount: r.audit.amount, cur: r.audit.currency, src: r.audit.source, user: r.audit.user_id, end: r.audit.period_end },
    { id: "pay_9", order: "order_9", amount: 19900, cur: "INR", src: "webhook", user: "u1", end: "2026-07-20T00:00:00.000Z" },
  );
});
test("charged never moves the paid-through date backwards on the same plan", () => {
  const r = run("subscription.charged", {
    stored: row({ current_period_end: "2026-08-01T00:00:00Z" }),
    entity: { id: "sub_B", plan_id: "plan_pm", current_end: sec("2026-07-01T00:00:00Z") },
  });
  assert.equal(r.patch.current_period_end, "2026-08-01T00:00:00.000Z");
});
test("audit row only with a payment entity; order id falls back to sub_<payment>", () => {
  const e = { id: "sub_B", plan_id: "plan_pm", current_end: sec("2026-07-20T00:00:00Z") };
  assert.equal(run("subscription.charged", { stored: row(), entity: e }).audit, undefined);
  assert.equal(run("subscription.charged", { stored: row(), entity: e, payment: { id: "pay_1", amount: 1 } }).audit.order_id, "sub_pay_1");
});
test("charged applying a scheduled Pro->Max change clears pending_plan", () => {
  const r = run("subscription.charged", {
    stored: row({ plan: "pro", pending_plan: "max" }),
    entity: { id: "sub_B", plan_id: "plan_mm", current_end: sec("2026-07-20T00:00:00Z") },
  });
  assert.equal(r.patch.plan, "max");
  assert.equal(r.patch.pending_plan, null);
});

test("payment.failed on a paid subscription -> past_due with a 3-day grace, then Free", () => {
  const evMs = Date.parse("2026-06-20T01:00:00Z");
  const r = run("payment.failed", { stored: row(), payment: { id: "pay_f" }, eventCreatedMs: evMs });
  assert.equal(r.patch.status, "past_due");
  assert.equal(r.patch.grace_until, new Date(evMs + GRACE_MS).toISOString());
  const merged = { ...row(), ...r.patch };
  assert.equal(effectivePlanFromRow(merged, evMs + 2 * 86400000), "pro");
  assert.equal(effectivePlanFromRow(merged, evMs + 3 * 86400000 + 1000), "free");
});
test("repeat failures do not extend the grace window", () => {
  const first = "2026-06-21T00:00:00.000Z";
  const r = run("payment.failed", {
    stored: row({ status: "past_due", grace_until: first }),
    payment: { id: "pay_f2" },
    eventCreatedMs: Date.parse("2026-06-22T00:00:00Z"),
  });
  assert.equal(r.patch.grace_until, first);
});
test("failed FIRST payment (row still 'created') changes nothing", () => {
  const r = run("payment.failed", { stored: row({ status: "created", current_period_end: null }), payment: { id: "pay_f" } });
  assert.equal(r.action, "ignore");
});
test("subscription.pending behaves like a failed renewal", () => {
  const r = run("subscription.pending", { stored: row(), entity: { id: "sub_B" } });
  assert.equal(r.patch.status, "past_due");
  assert.ok(r.patch.grace_until);
});

test("halted: Free immediately", () => {
  const stored = row({ current_period_end: "2026-12-01T00:00:00Z" });
  const r = run("subscription.halted", { stored, entity: { id: "sub_B" } });
  assert.equal(r.patch.status, "halted");
  assert.equal(effectivePlanFromRow({ ...stored, ...r.patch }, NOW), "free");
});
test("cancelled/completed: access kept to current_period_end then Free", () => {
  const r = run("subscription.cancelled", { stored: row(), entity: { id: "sub_B" } });
  assert.equal(r.patch.status, "cancelled");
  assert.equal(r.patch.cancel_at_period_end, true);
  const merged = { ...row(), ...r.patch };
  assert.equal(effectivePlanFromRow(merged, NOW), "pro");
  assert.equal(effectivePlanFromRow(merged, Date.parse("2026-06-21T00:00:00Z")), "free");
  assert.equal(run("subscription.completed", { stored: row(), entity: { id: "sub_B" } }).patch.status, "cancelled");
});
test("unhandled events are ignored", () => {
  assert.equal(run("subscription.authenticated", { stored: row(), entity: { id: "sub_B" } }).action, "ignore");
});

test("planAtLeast", () => {
  assert.ok(planAtLeast("max", "pro") && planAtLeast("pro", "pro") && !planAtLeast("free", "pro") && !planAtLeast("pro", "max"));
});
test("subscriptionView: recurring can cancel; cancelling cannot; legacy order cannot; halted can still cancel", () => {
  const live = row({ current_period_end: "2026-07-01T00:00:00Z" });
  assert.equal(subscriptionView(live, NOW).can_cancel, true);
  assert.equal(subscriptionView({ ...live, cancel_at_period_end: true }, NOW).can_cancel, false);
  assert.equal(subscriptionView({ ...live, provider_subscription_id: "order_X" }, NOW).can_cancel, false);
  const halted = subscriptionView({ ...live, status: "halted" }, NOW);
  assert.deepEqual([halted.plan, halted.paid_plan, halted.can_cancel], ["free", "pro", true]);
  assert.equal(subscriptionView({ ...live, status: "halted", cancel_at_period_end: true }, NOW), null);
  assert.equal(subscriptionView({ ...live, status: "created", current_period_end: null }, NOW), null);
});

test("per-currency plan ids; kill switch; incomplete currency -> not configured", () => {
  assert.equal(planId("pro", "monthly", "INR", ENV), "plan_pm");
  assert.equal(planId("pro", "monthly", "USD", ENV), "plan_pm_usd");
  assert.equal(planId("max", "yearly", "USD", ENV), null);
  assert.equal(subscriptionsConfigured("INR", ENV), true);
  assert.equal(subscriptionsConfigured("USD", ENV), false);
  assert.equal(subscriptionsConfigured("INR", { ...ENV, RAZORPAY_SUBSCRIPTIONS_ENABLED: "" }), false);
  assert.equal(subscriptionsEnabled({ RAZORPAY_SUBSCRIPTIONS_ENABLED: "off" }), false);
});

test("geo: proxy hops configurable; header only when trusted; re-detect unless user-set", () => {
  assert.equal(trustProxyHops({}), 1);
  assert.equal(trustProxyHops({ TRUST_PROXY_HOPS: "2" }), 2);
  assert.equal(trustProxyHops({ TRUST_PROXY_HOPS: "0" }), 0);
  assert.equal(trustProxyHops({ TRUST_PROXY_HOPS: "banana" }), 1);
  const req = { headers: { "cf-ipcountry": "in" } };
  const prev = process.env.TRUST_GEO_HEADERS;
  delete process.env.TRUST_GEO_HEADERS;
  assert.equal(countryFromHeaders(req), null);
  process.env.TRUST_GEO_HEADERS = "true";
  assert.equal(countryFromHeaders(req), "IN");
  if (prev === undefined) delete process.env.TRUST_GEO_HEADERS;
  else process.env.TRUST_GEO_HEADERS = prev;
  assert.equal(shouldRedetectCountry({ country: "US", country_source: "ip" }), true);
  assert.equal(shouldRedetectCountry({ country: "US", country_source: null }), true);
  assert.equal(shouldRedetectCountry({ country: "US", country_source: "user" }), false);
  assert.equal(shouldRedetectCountry({ country: null }), true);
});

// ── price change: retired plan ids, price guard, the price a subscriber really pays ──
const ENV2 = { ...ENV, RAZORPAY_PLAN_PRO_MONTHLY: "plan_new", RAZORPAY_LEGACY_PLAN_IDS: "plan_pm=pro:monthly:INR, plan_py=pro:yearly:INR" };

test("legacy plan ids: parsed, never sold again, bad entries skipped", () => {
  assert.deepEqual(planFromRazorpayPlanId("plan_pm", ENV2), { plan: "pro", period: "monthly", currency: "INR" });
  assert.deepEqual(planFromRazorpayPlanId("plan_new", ENV2), { plan: "pro", period: "monthly", currency: "INR" });
  assert.equal(planId("pro", "monthly", "INR", ENV2), "plan_new");
  assert.equal(planFromRazorpayPlanId("plan_other", ENV2), null);
  const err = console.error;
  console.error = () => {};
  try {
    const m = legacyPlanIds({ RAZORPAY_LEGACY_PLAN_IDS: "x, a=gold:monthly:INR, b=pro:weekly:INR, c=pro:monthly:EUR, =pro:monthly:INR, d=max:yearly:usd,," });
    assert.deepEqual([...m], [["d", { plan: "max", period: "yearly", currency: "USD" }]]);
  } finally {
    console.error = err;
  }
});

test("renewal of an existing 199 subscriber on the old plan id keeps Pro", () => {
  const r = reduceSubscriptionEvent({
    event: "subscription.charged", now: NOW, subscriptionId: "sub_B",
    resolvePlan: (id) => planFromRazorpayPlanId(id, ENV2),
    stored: row(),
    entity: { id: "sub_B", plan_id: "plan_pm", current_end: sec("2026-07-20T00:00:00Z") },
    payment: { id: "pay_old", order_id: "order_old", amount: 19900, currency: "INR" },
  });
  assert.equal(r.action, "patch");
  assert.equal(r.patch.plan, "pro");
  assert.equal(r.patch.status, "active");
  assert.equal(r.patch.billing_period, "monthly");
  assert.equal(r.patch.provider_plan_id, "plan_pm");
  assert.equal(effectivePlanFromRow({ ...row(), ...r.patch }, NOW), "pro");
});

const rzpPlan = (amount, o = {}) => ({ period: "monthly", interval: 1, ...o, item: { amount, currency: "INR", ...o.item } });
const quiet = async (fn) => {
  const err = console.error;
  const lines = [];
  console.error = (...a) => lines.push(a.join(" "));
  try { await fn(); } finally { console.error = err; }
  return lines;
};

test("price guard: equal passes and is cached; a different amount, currency or period is refused and logged", async () => {
  const plans = { ok: rzpPlan(29900), old: rzpPlan(19900), usd: rzpPlan(29900, { item: { currency: "USD" } }), week: rzpPlan(29900, { period: "weekly" }), y12: rzpPlan(299000, { interval: 12 }) };
  let calls = 0;
  let t = NOW;
  const g = createPlanPrices({ fetch: async (id) => { calls += 1; return plans[id]; }, now: () => t });
  const want = { amount: 29900, currency: "INR", period: "monthly" };
  await g.assertPlanPrice({ planIdValue: "ok", ...want });
  await g.assertPlanPrice({ planIdValue: "ok", ...want });
  assert.equal(calls, 1, "cached");
  t += 7 * 3600_000;
  await g.assertPlanPrice({ planIdValue: "ok", ...want });
  assert.equal(calls, 2, "checked again after 6 h");
  const lines = await quiet(async () => {
    for (const id of ["old", "usd", "week"]) {
      await assert.rejects(g.assertPlanPrice({ planIdValue: id, ...want }), (e) => e.code === "price_mismatch" && e.status === 409, id);
    }
  });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /MISMATCH.*19900.*29900/);
  await g.assertPlanPrice({ planIdValue: "y12", amount: 299000, currency: "INR", period: "yearly" });
});

test("price guard fails closed when Razorpay cannot be read, and recovers on the next try", async () => {
  let up = false;
  const g = createPlanPrices({ fetch: async () => { if (!up) throw new Error("down"); return rzpPlan(29900); }, now: () => NOW });
  const want = { planIdValue: "p", amount: 29900, currency: "INR", period: "monthly" };
  await quiet(() => assert.rejects(g.assertPlanPrice(want), (e) => e.code === "price_unverified" && e.status === 503));
  up = true;
  await g.assertPlanPrice(want);
  const hung = createPlanPrices({ fetch: () => new Promise(() => {}), timeoutMs: 20 });
  await quiet(() => assert.rejects(hung.assertPlanPrice(want), (e) => e.code === "price_unverified"));
});

test("a tab that still shows the old price is refused", () => {
  const now = { amount: 29900, currency: "INR" };
  assertShownPrice(undefined, now);
  assertShownPrice({ amount: 29900, currency: "INR" }, now);
  assert.throws(() => assertShownPrice({ amount: 19900, currency: "INR" }, now), (e) => e.code === "price_changed" && e.status === 409);
  assert.throws(() => assertShownPrice({ amount: 29900, currency: "USD" }, now), (e) => e.code === "price_changed");
});

test("your plan shows what the subscriber really pays, or no price", async () => {
  const summary = { plan: "pro", subscription: { plan: "pro", recurring: true } };
  const g = createPlanPrices({ fetch: async (id) => (id === "plan_pm" ? rzpPlan(19900) : null) });
  const withRow = (r) => withPaidPrice(summary, "u1", g.planPrice, async () => r);
  assert.deepEqual((await withRow({ provider_plan_id: "plan_pm" })).subscription.price, { amount: 19900, currency: "INR", period: "monthly" });
  assert.equal((await withRow({ provider_plan_id: "gone" })).subscription.price, null);
  assert.equal((await withRow({})).subscription.price, null);
  assert.equal(summary.subscription.price, undefined, "the cached summary is not changed");
  const coupon = { subscription: { plan: "pro", recurring: false } };
  assert.equal((await withPaidPrice(coupon, "u1", g.planPrice, async () => { throw new Error("not read"); })).subscription.price, null);
  assert.deepEqual(await withPaidPrice({ subscription: null }, "u1", g.planPrice), { subscription: null });
});
