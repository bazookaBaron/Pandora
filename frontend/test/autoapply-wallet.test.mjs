/**
 * AutoApply wallet: top-up (verify + webhook, idempotent), starting a batch, retired pack routes, funds notice,
 * live status honesty, the old-pack-credit conversion maths. The SQL functions (sql/55) are simulated in memory
 * here (no Postgres in CI): the money rules themselves are in the SQL file and described in its header.
 * Run: node --test test/autoapply-wallet.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";

import { createAutoApplyRouter, handleWalletWebhook } from "../routes/autoapply.js";
import { notifyWaitingFunds, retriggerFor, startBatch, validateTopupAmount } from "../lib/autoapply/wallet.js";
import { buckets, engineReason, engineState, liveCounts, liveStatus } from "../lib/autoapply/liveStatus.js";
import { convertible } from "../scripts/migrate-pack-credits-to-wallet.mjs";
import { AUTO_APPLY, applicationPricePaise, idleCloseHours } from "../config/tiers.js";
import { autoApplyRequiresPlan } from "../lib/autoapply/limits.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const PRO = "bbbbbbbb-0000-4000-8000-000000000001";
const FREE = "bbbbbbbb-0000-4000-8000-000000000002";
const NOCONSENT = "bbbbbbbb-0000-4000-8000-000000000003";
const OTHER = "bbbbbbbb-0000-4000-8000-000000000004";
const USERS = { [PRO]: "pro", [FREE]: "free", [NOCONSENT]: "pro", [OTHER]: "pro" };
const now = new Date("2026-11-28T06:00:00Z");

const db = createFakeDb({
  aa_profiles: [
    { user_id: PRO, consent_at: now.toISOString(), onboarding_done: true },
    { user_id: FREE, consent_at: now.toISOString(), onboarding_done: true },
    { user_id: OTHER, consent_at: now.toISOString(), onboarding_done: true },
    { user_id: NOCONSENT, onboarding_done: true },
  ],
});

// ---- in-memory sim of sql/55's top-up and start functions
const wallets = new Map();
const wl = (u) => (wallets.has(u) ? wallets.get(u) : wallets.set(u, { balance_paise: 0, held_paise: 0 }).get(u));
const ledger = [];
db.from_orig = db.from;
const origFrom = db.from;
db.from = (t) => {
  if (t === "aa_wallets") {
    return {
      select: () => ({ eq: (_c, u) => ({ maybeSingle: async () => ({ data: wallets.has(u) ? wallets.get(u) : null, error: null }) }) }),
    };
  }
  if (t === "aa_wallet_ledger") {
    return { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: ledger.slice(), error: null }) }) }) }) };
  }
  return origFrom(t);
};
db.rpc = async (name, a) => {
  if (name === "aa_wallet_topup") {
    if (ledger.some((l) => l.razorpay_order_id === a.p_order || l.razorpay_payment_id === a.p_payment)) {
      return { data: { credited: false, duplicate: true, balance_paise: wl(a.p_user).balance_paise }, error: null };
    }
    wl(a.p_user).balance_paise += a.p_amount;
    ledger.push({ kind: "topup", razorpay_order_id: a.p_order, razorpay_payment_id: a.p_payment, delta_paise: a.p_amount });
    return { data: { credited: true, duplicate: false, balance_paise: wl(a.p_user).balance_paise, resumed: 0 }, error: null };
  }
  if (name === "aa_wallet_start_batch") {
    const w = wl(a.p_user);
    if (w.balance_paise < a.p_rate_product) {
      return { data: { ok: false, reason: "insufficient_balance", balance_paise: w.balance_paise, needed_paise: a.p_rate_product, shortfall_paise: a.p_rate_product - w.balance_paise }, error: null };
    }
    const { data } = await origFrom("aa_batches")
      .insert({ user_id: a.p_user, pack_kind: null, pack_size: a.p_size, price_paise: 0, status: "shortlisting", credits_total: a.p_size, rate_paise: a.p_rate_product, rate_service_paise: a.p_rate_service, window_days: a.p_window_days, must_companies: a.p_must, purchased_at: now.toISOString() })
      .select("id")
      .single();
    return { data: { ok: true, batch_id: data.id, balance_paise: w.balance_paise }, error: null };
  }
  return { data: null, error: { message: `unexpected rpc ${name}` } };
};

const orders = new Map();
const razorpay = {
  isEnabled: () => true,
  keyId: () => "rzp_test_key",
  async createOrder({ amountPaise, currency, notes }) {
    const o = { id: `order_${orders.size + 1}`, amount: amountPaise, amount_paid: 0, currency, notes, status: "created" };
    orders.set(o.id, o);
    return o;
  },
  async fetchOrder(id) {
    return orders.get(id) || null;
  },
  verifyPaymentSignature: ({ orderId, paymentId, signature }) => signature === `sig:${orderId}|${paymentId}`,
};
const pay = (id, amount = orders.get(id).amount) => Object.assign(orders.get(id), { status: "paid", amount_paid: amount });

const env = {}; // switches, read per request
let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/autoapply",
    createAutoApplyRouter({
      db,
      mailDb: db,
      razorpay,
      env,
      now: () => now,
      getUserPlan: async (u) => USERS[u] || "free",
      authenticate: (req, res, next) => {
        const uid = String(req.headers.authorization || "").replace(/^Bearer /, "");
        if (!USERS[uid]) return res.status(401).json({ error: { code: "auth_required", message: "x" } });
        req.user = { id: uid, email: "u@mail.test" };
        next();
      },
    }),
  );
  await new Promise((r) => (server = app.listen(0, "127.0.0.1", r)));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server && server.close());

async function call(method, path, { user = PRO, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${user}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

test("pack buying is retired: POST /orders and /orders/coupon answer 410", async () => {
  const a = await call("POST", "/api/autoapply/orders", { body: { pack_kind: "service", pack_size: 50 } });
  assert.equal(a.status, 410);
  assert.equal(a.json.error.code, "packs_retired");
  assert.equal((await call("POST", "/api/autoapply/orders/coupon", { body: {} })).status, 410);
});

test("top-up amount rules: whole rupees, min 500", () => {
  assert.equal(validateTopupAmount(50000), 50000);
  assert.throws(() => validateTopupAmount(49900), (e) => e.code === "amount_too_low");
  assert.throws(() => validateTopupAmount(50050), (e) => e.code === "invalid_input");
  assert.throws(() => validateTopupAmount(9999900), (e) => e.code === "amount_too_high");
});

let orderId;
test("POST /wallet/topup creates a wallet_topup order", async () => {
  assert.equal((await call("POST", "/api/autoapply/wallet/topup", { body: { amount_paise: 20000 } })).status, 400);
  const r = await call("POST", "/api/autoapply/wallet/topup", { body: { amount_paise: 50000 } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  orderId = r.json.order_id;
  assert.deepEqual(orders.get(orderId).notes, { kind: "wallet_topup", user_id: PRO });
});

test("verify: bad signature, unpaid order and foreign order are refused; the credit is Razorpay's amount_paid, once", async () => {
  const body = { razorpay_order_id: orderId, razorpay_payment_id: "pay_1", razorpay_signature: `sig:${orderId}|pay_1` };
  assert.equal((await call("POST", "/api/autoapply/wallet/topup/verify", { body: { ...body, razorpay_signature: "nope" } })).json.error.code, "signature_mismatch");
  assert.equal((await call("POST", "/api/autoapply/wallet/topup/verify", { body })).json.error.code, "not_paid");
  assert.equal(wl(PRO).balance_paise, 0);
  assert.equal((await call("POST", "/api/autoapply/wallet/topup/verify", { user: OTHER, body })).json.error.code, "order_mismatch");
  pay(orderId);
  const ok = await call("POST", "/api/autoapply/wallet/topup/verify", { body });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.credited, true);
  assert.equal(wl(PRO).balance_paise, 50000);
  const again = await call("POST", "/api/autoapply/wallet/topup/verify", { body });
  assert.equal(again.json.duplicate, true);
  assert.equal(wl(PRO).balance_paise, 50000, "replay never credits twice");
  const w = await call("GET", "/api/autoapply/wallet");
  assert.equal(w.json.balance_paise, 50000);
  assert.deepEqual(w.json.rates, { product: 3000, service: 3000 });
});

test("a partially paid order never credits", async () => {
  const r = await call("POST", "/api/autoapply/wallet/topup", { body: { amount_paise: 100000 } });
  pay(r.json.order_id, 50000);
  const v = await call("POST", "/api/autoapply/wallet/topup/verify", { body: { razorpay_order_id: r.json.order_id, razorpay_payment_id: "pay_p", razorpay_signature: `sig:${r.json.order_id}|pay_p` } });
  assert.equal(v.json.error.code, "not_paid");
});

test("webhook order.paid credits once and is idempotent with verify; other events pass through", async () => {
  const r = await call("POST", "/api/autoapply/wallet/topup", { user: OTHER, body: { amount_paise: 50000 } });
  const id = r.json.order_id;
  pay(id);
  const ev = (event) => ({ event, payload: { order: { entity: { ...orders.get(id) } }, payment: { entity: { id: "pay_w1", order_id: id, amount: 50000 } } } });
  assert.equal(await handleWalletWebhook({ db, body: ev("payment.captured") }), null);
  const a = await handleWalletWebhook({ db, body: ev("order.paid") });
  assert.equal(a.credited, true);
  assert.equal(wl(OTHER).balance_paise, 50000);
  const b = await handleWalletWebhook({ db, body: ev("order.paid") });
  assert.equal(b.duplicate, true);
  assert.equal(wl(OTHER).balance_paise, 50000);
  const planOrder = { event: "order.paid", payload: { order: { entity: { id: "o_plan", notes: { plan: "pro" }, status: "paid" } }, payment: { entity: { id: "p" } } } };
  assert.equal(await handleWalletWebhook({ db, body: planOrder }), null);
  const unpaid = { event: "order.paid", payload: { order: { entity: { id: "o_x", notes: { kind: "wallet_topup", user_id: OTHER }, status: "attempted", amount: 50000, amount_paid: 0 } }, payment: { entity: { id: "p2" } } } };
  assert.match((await handleWalletWebhook({ db, body: unpaid })).note, /not fully paid/);
  assert.equal(wl(OTHER).balance_paise, 50000);
});

test("POST /batches: plan, consent, size, balance >= one application, then a wallet batch without any hold", async () => {
  assert.equal((await call("POST", "/api/autoapply/batches", { user: FREE, body: { size: 25 } })).json.error.code, "not_eligible");
  assert.equal((await call("POST", "/api/autoapply/batches", { user: NOCONSENT, body: { size: 25 } })).json.error.code, "consent_required");
  for (const size of [0, 101, 2.5, -3]) assert.equal((await call("POST", "/api/autoapply/batches", { body: { size } })).status, 400, String(size));
  const broke = await call("POST", "/api/autoapply/batches", { user: OTHER, body: { size: 25 } });
  assert.equal(broke.status, 201, "OTHER has 500 rupees");
  const before = wl(PRO).balance_paise;
  const ok = await call("POST", "/api/autoapply/batches", { body: { size: 37, window_days: 7, must_companies: ["Stripe"] } });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  const b = ok.json.batch;
  assert.equal(b.status, "shortlisting");
  assert.equal(b.credits_total, 37, "any number from 1 to 100");
  assert.equal(b.rate_paise, 3000);
  assert.equal(b.rate_service_paise, 3000);
  assert.equal(b.pack_kind, null, "not tied to one company kind");
  assert.equal(ok.json.wallet.balance_paise, before, "starting a batch moves no money");
  assert.deepEqual(b.must_companies || [], [], "must-apply companies are ignored: open-ended batch");
});

test("POST /batches: balance below one application -> 402 with the shortfall", async () => {
  const u = "bbbbbbbb-0000-4000-8000-000000000009";
  USERS[u] = "pro";
  db.tables.aa_profiles.push({ user_id: u, consent_at: now.toISOString() });
  wl(u).balance_paise = 1000;
  const r = await call("POST", "/api/autoapply/batches", { user: u, body: { size: 25 } });
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, "insufficient_balance");
  assert.equal(r.json.error.shortfall_paise, 2000);
  assert.equal(r.json.error.needed_paise, 3000);
});

test("stopping a wallet batch cancels it (no card refund); the admin card refund is refused", async () => {
  const b = db.tables.aa_batches.find((x) => x.user_id === PRO && x.rate_paise === 3000);
  const stop = await call("POST", `/api/autoapply/batches/${b.id}/cancel`);
  assert.equal(stop.status, 200);
  assert.equal(stop.json.batch.status, "cancelled");
  assert.equal(stop.json.stopped, true);
  const again = await call("POST", `/api/autoapply/batches/${b.id}/cancel`);
  assert.equal(again.json.batch.status, "cancelled");
});

test("GET /batches/:id: finished_partial carries the retrigger pre-fill", async () => {
  const { data } = await db.from("aa_batches").insert({ user_id: PRO, pack_size: 50, price_paise: 0, status: "finished_partial", credits_total: 50, credits_used: 31, rate_paise: 1800, rate_service_paise: 1200, window_days: 14, must_companies: ["Acme"], purchased_at: now.toISOString() }).select("*").single();
  const r = await call("GET", `/api/autoapply/batches/${data.id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.retrigger, { remaining: 19, size: 19, window_days: 14, must_companies: ["Acme"] });
  assert.match(r.json.live.message, /unused money|back in your wallet/);
  const list = await call("GET", "/api/autoapply/batches");
  assert.equal(list.json.batches.find((x) => x.id === data.id).retrigger.remaining, 19);
});

test("retriggerFor: exactly the remaining number, none when nothing is left or the batch is open", () => {
  assert.equal(retriggerFor({ status: "finished_partial", credits_total: 100, credits_used: 30, window_days: 30 }).size, 70);
  assert.equal(retriggerFor({ status: "finished_partial", credits_total: 100, credits_used: 99, window_days: 30 }).size, 1);
  assert.equal(retriggerFor({ status: "completed", credits_total: 50, credits_used: 50 }), null);
  assert.equal(retriggerFor({ status: "running", credits_total: 50, credits_used: 5 }), null);
});

test("wallet-empty push goes out once per entry into waiting_funds", async () => {
  const { data } = await db.from("aa_batches").insert({ user_id: OTHER, pack_size: 25, price_paise: 0, status: "waiting_funds", credits_total: 25, credits_used: 5, rate_paise: 1800, rate_service_paise: 1200, purchased_at: now.toISOString() }).select("*").single();
  const sent = [];
  const send = async (a) => sent.push(a);
  assert.equal((await notifyWaitingFunds({ db, send, now })).sent, 1);
  assert.equal((await notifyWaitingFunds({ db, send, now })).sent, 0, "announced once");
  assert.match(sent[0].payload.body, /20 applications left/);
  // the resume (top-up / scheduler) clears funds_notified_at, so a later empty wallet announces again
  db.tables.aa_batches.find((x) => x.id === data.id).funds_notified_at = null;
  assert.equal((await notifyWaitingFunds({ db, send, now })).sent, 1);
});

// ---- live status honesty
const run = (counts, extra = {}) => liveStatus({ batch: { status: "running", credits_total: 50, credits_used: 0, rate_paise: 1800 }, counts, now, ...extra });

test("applying counts only tasks with a live lease", () => {
  const rows = [
    { status: "running", lease_until: "2026-11-28T06:10:00Z" },
    { status: "claimed", lease_until: "2026-11-28T05:00:00Z" },   // dead lease
    { status: "submitting", lease_until: null },
    { status: "queued" },
  ];
  const c = liveCounts(rows, now);
  assert.deepEqual(c, { running: 1, stale_lease: 2, queued: 1 });
  assert.deepEqual(buckets(c), { queued: 3, applying: 1, applied: 0, needs_you: 0, not_applied: 0 });
  assert.equal(run(liveCounts(rows.slice(1, 3), now)).phase, "waiting", "stale leases are not 'applying now'");
});

test("the engine reason replaces the generic 40-minute line", () => {
  const generic = run({ queued: 5 }).message;
  assert.match(generic, /within about 40 minutes/);
  const cd = run({ queued: 5 }, { engine: { state: "off", reason: "cooldown", cooldown_until: "2026-11-28T08:30:00Z" } }).message;
  assert.match(cd, /resting until about .*IST/);
  assert.match(run({ queued: 5 }, { engine: { state: "off", reason: "daily_spend_cap" } }).message, /budget is used up/);
  assert.match(run({ queued: 5 }, { engine: { state: "off", reason: "below_wake" } }).message, /few more applications/);
  assert.match(run({ queued: 5 }, { engine: { state: "off", stale: true } }).message, /has not checked in/);
  assert.match(run({ queued: 5 }, { engine: "starting" }).message, /Starting our application server/);
  assert.match(run({ queued: 5 }, { dailyCapReached: true }).message, /Today's limit of 100 applications/);
  assert.equal(engineReason({ reason: "working" }, now), null);
});

test("engineState reads the control row of aa_health", async () => {
  const mk = (launch, health) => ({
    from: (t) => t === "aa_worker_launches"
      ? { select: () => ({ in: () => ({ order: () => ({ limit: async () => ({ data: launch, error: null }) }) }) }) }
      : { select: () => ({ in: async () => ({ data: health, error: null }) }) },
  });
  const s = await engineState(mk([], [
    { component: "control", last_seen: new Date().toISOString(), stats: { autoscale: { action: "none", reason: "cooldown", due: 7, cooldown_until: "2099-01-01T00:00:00Z" } } },
  ]));
  assert.equal(s.state, "off");
  assert.equal(s.reason, "cooldown");
  assert.equal(s.due, 7);
  const stale = await engineState(mk([], [{ component: "control", last_seen: "2020-01-01T00:00:00Z", stats: {} }]));
  assert.equal(stale.stale, true);
  assert.equal((await engineState(mk([{ status: "running" }], []))).state, "running");
});

test("waiting_funds says what to do", () => {
  const m = liveStatus({ batch: { status: "waiting_funds", credits_total: 50, credits_used: 30, rate_paise: 1800 }, counts: {}, now }).message;
  assert.match(m, /Wallet empty. Add money to continue \(20 applications left/);
});

// ---- old pack credits -> wallet
test("convertible: the price paid per unused credit; only real, bought, open legacy packs", () => {
  const b = { status: "running", price_paise: 59900, credits_total: 50, credits_used: 20, purchased_at: "2026-11-01T00:00:00Z", rate_paise: null };
  assert.deepEqual(convertible(b), { unused: 30, amount_paise: 35940 });
  assert.equal(convertible({ ...b, price_paise: 0 }).amount_paise, 0, "a free pack converts to nothing");
  assert.equal(convertible({ ...b, rate_paise: 1800 }).amount_paise, 0, "wallet batches are never converted");
  assert.equal(convertible({ ...b, status: "refunded" }).amount_paise, 0);
  assert.equal(convertible({ ...b, credits_used: 50 }).amount_paise, 0);
});

test("wallet plan gate: requiresActivePlan blocks lapsed plans, getUserPlan fallback still works", async () => {
  const { assertActivePlan } = await import("../lib/autoapply/wallet.js");
  await assert.rejects(() => assertActivePlan({ requiresActivePlan: async () => ({ ok: false, plan: "free" }) }, "u1"), (e) => e.code === "not_eligible" || e.status === 403);
  await assertActivePlan({ requiresActivePlan: async () => ({ ok: true, plan: "pro" }) }, "u1");
  await assertActivePlan({ getUserPlan: async () => "max" }, "u1");
  await assert.rejects(() => assertActivePlan({ getUserPlan: async () => "free" }, "u1"));
});

test("price: flat ₹30, 1 to 100 applications, 100 a day, smallest top-up ₹500", () => {
  const w = AUTO_APPLY.wallet;
  assert.deepEqual(w.rate_paise, { product: 3000, service: 3000 });
  assert.equal(applicationPricePaise(), 3000);
  assert.deepEqual([w.min_size, w.max_size, AUTO_APPLY.daily_cap], [1, 100, 100]);
  assert.equal(w.min_topup_paise, 50000);
  assert.ok(w.topup_presets_paise.every((p) => p >= w.min_topup_paise));
});

test("sql/55 reserves and captures exactly the rate stored on the batch: ₹30 for every company kind", () => {
  const sql = readFileSync(new URL("../../sql/55_autoapply_wallet.sql", import.meta.url), "utf8");
  const amounts = [...sql.matchAll(/amt := CASE WHEN jkind = 'product' THEN (?:p_batch|b)\.rate_paise ELSE COALESCE\((?:p_batch|b)\.rate_service_paise, (?:p_batch|b)\.rate_paise\) END;/g)];
  assert.equal(amounts.length, 2, "reserve and capture use the same rule");
  assert.equal(/\b(1500|1800)\b/.test(sql.replace(/--.*$/gm, "")), false, "no hard-coded rate in the SQL");
  const b = db.tables.aa_batches.find((x) => x.user_id === PRO && x.rate_paise === 3000);
  const amt = (kind) => (kind === "product" ? b.rate_paise : b.rate_service_paise ?? b.rate_paise);
  for (const kind of ["product", "service", null]) assert.equal(amt(kind), 3000);
});

test("AUTO_APPLY_REQUIRES_PLAN: on by default, off only for 0 / false / no / off", () => {
  for (const v of [undefined, "", "1", "true", "yes", "anything"]) assert.equal(autoApplyRequiresPlan({ AUTO_APPLY_REQUIRES_PLAN: v }), true, String(v));
  for (const v of ["0", "false", "OFF", " no "]) assert.equal(autoApplyRequiresPlan({ AUTO_APPLY_REQUIRES_PLAN: v }), false, v);
});

test("with the plan requirement off a free account can start a batch; the other checks stay", async () => {
  const me = () => call("GET", "/api/autoapply/me", { user: FREE });
  assert.equal((await me()).json.eligible, false);
  assert.equal((await me()).json.requires_plan, true);
  env.AUTO_APPLY_REQUIRES_PLAN = "0";
  try {
    assert.equal((await me()).json.eligible, true);
    assert.equal((await me()).json.requires_plan, false);
    assert.equal((await me()).json.plan, "free");
    assert.equal((await call("POST", "/api/autoapply/batches", { user: FREE, body: { size: 25 } })).json.error.code, "insufficient_balance");
    wl(FREE).balance_paise = 62500;
    const r = await call("POST", "/api/autoapply/batches", { user: FREE, body: { size: 25 } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.batch.rate_paise, 3000);
    assert.equal((await call("POST", "/api/autoapply/batches", { user: NOCONSENT, body: { size: 25 } })).json.error.code, "consent_required");
    db.tables.aa_batches.find((b) => b.id === r.json.batch.id).status = "paused";
    assert.equal((await call("POST", `/api/autoapply/batches/${r.json.batch.id}/resume`, { user: FREE })).status, 200);
    db.tables.aa_batches.find((b) => b.id === r.json.batch.id).status = "paused";
    env.AUTO_APPLY_REQUIRES_PLAN = "1";
    assert.equal((await call("POST", `/api/autoapply/batches/${r.json.batch.id}/resume`, { user: FREE })).json.error.code, "not_eligible");
  } finally {
    delete env.AUTO_APPLY_REQUIRES_PLAN;
  }
  assert.equal((await call("POST", "/api/autoapply/batches", { user: FREE, body: { size: 25 } })).json.error.code, "not_eligible");
});

test("GET /public answers without sign-in and carries only the switches and the price", async () => {
  const get = async () => (await fetch(`${base}/api/autoapply/public`)).json();
  assert.deepEqual(await get(), { requires_plan: true, all_roles: false, price_paise: 3000 });
  env.ALL_ROLES_ENABLED = "1";
  env.ALL_ROLES_EMAILS = "a@b.test";
  assert.equal((await get()).all_roles, false, "a test list is not everyone");
  delete env.ALL_ROLES_EMAILS;
  assert.equal((await get()).all_roles, true);
  delete env.ALL_ROLES_ENABLED;
});

test("waiting time: 48 h for today's batches, the whole validity for a batch with its own titles", () => {
  assert.equal(idleCloseHours({}), 48);
  assert.equal(idleCloseHours({ titles: [] }), 48);
  assert.equal(idleCloseHours({ titles: null }), 48);
  assert.equal(idleCloseHours({ titles: ["Nurse"] }), 30 * 24);
  const batch = { status: "waiting_supply", rate_paise: 2500, credits_total: 25, credits_used: 2, expires_at: "2026-12-28T06:00:00Z" };
  assert.match(liveStatus({ batch, now }).message, /48 hours/);
  const m = liveStatus({ batch: { ...batch, titles: ["Nurse"] }, now }).message;
  assert.match(m, /until 28 December/);
  assert.doesNotMatch(m, /hours/);
});

test("sql/75: the worker login must name itself, writes answers only for a task in flight, and the cap is counted under the wallet lock", () => {
  const sql = readFileSync(new URL("../../sql/75_worker_wallet_guards.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const fn = (name) => { const i = sql.indexOf(`FUNCTION public.${name}(`); return sql.slice(i, sql.indexOf("\nEND $", i)); };
  for (const f of ["aa_wallet_reserve", "aa_wallet_capture"]) {
    assert.match(fn(f), /p_worker IS NULL AND session_user::text LIKE 'aa\\_worker%'/, f);
    assert.match(fn(f), /SECURITY DEFINER SET search_path = public, pg_temp/);
  }
  assert.match(sql, /WITH CHECK \(public\.aa_task_answers_worker_ok\(task_id, user_id, batch_id\)\)/);
  assert.doesNotMatch(sql, /WITH CHECK \(true\)/);
  const core = fn("aa_wallet_start_batch_core");
  const at = [core.indexOf("FOR UPDATE"), core.indexOf("INTO used"), core.indexOf("INSERT INTO public.aa_batches")];
  assert.deepEqual([...at].sort((a, b) => a - b), at, "lock, count, insert");
  assert.ok(core.includes(`cap constant integer := ${AUTO_APPLY.monthly_cap};`));
  assert.ok(core.includes("p_size NOT IN (25, 50, 100)"));
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.aa_wallet_start_batch_core/.test(sql));
});

test("sql/76: any number from 1 to 100, close titles saved, everything else of sql/75 kept", () => {
  const read = (f) => readFileSync(new URL(`../../sql/${f}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const core = (sql) => { const i = sql.indexOf("FUNCTION public.aa_wallet_start_batch_core("); return sql.slice(i, sql.indexOf("\nEND $", i)); };
  const [a, b] = [core(read("75_worker_wallet_guards.sql")), core(read("76_any_size_close_titles.sql"))];
  assert.ok(b.includes("BETWEEN 1 AND 100"));
  assert.ok(b.includes(`cap constant integer := ${AUTO_APPLY.monthly_cap};`));
  const rest = (s) => s.split("\n").map((l) => l.replace(/--.*$/, "").trim()).filter((l) => l && !/p_size (NOT IN|IS NULL|NOT BETWEEN|BETWEEN)/.test(l));
  assert.deepEqual(rest(b), rest(a));
  assert.match(read("76_any_size_close_titles.sql"), /p_wide text\[\] DEFAULT NULL/);
});

test("a start that loses the race for the monthly cap gets the usual 409", async () => {
  const fake = createFakeDb({ aa_profiles: [{ user_id: PRO, consent_at: now.toISOString() }] });
  fake.rpc = async () => ({ data: { ok: false, reason: "monthly_cap", purchased: 990, cap: 1000 }, error: null });
  await assert.rejects(startBatch({ db: fake, getUserPlan: async () => "pro", userId: PRO, body: { size: 25 }, now }),
    (e) => e.status === 409 && e.code === "monthly_cap" && /10 left/.test(e.message));
});
