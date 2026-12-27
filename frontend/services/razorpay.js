/**
 * Razorpay — SERVER ONLY.
 *
 * Pro / Max are sold ONLY as recurring Razorpay Subscriptions (see the
 * "Subscriptions" section below). The one-time Orders helpers at the top
 * (createOrder / fetchOrder / verifyPaymentSignature / refund*) remain for
 * AutoApply packs and wallet top-ups, which are not plans.
 *
 * DORMANT when RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are unset: isEnabled()
 * is false and the routes 503. KEY_SECRET never leaves this module.
 */
import crypto from "node:crypto";
import Razorpay from "razorpay";
import { redact } from "../lib/aiClient.js";

let _client = null;
function client() {
  if (!isEnabled()) {
    const e = new Error("Razorpay is not configured.");
    e.status = 503;
    throw e;
  }
  if (!_client) {
    _client = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
  }
  return _client;
}

export function isEnabled() {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

/** Public key — safe to send to the browser. */
export function keyId() {
  return process.env.RAZORPAY_KEY_ID || null;
}

/**
 * Create an order. `amountPaise` must be a positive integer >= 100.
 * @returns {Promise<{ id, amount, currency, receipt, status, notes }>}
 */
export async function createOrder({ amountPaise, currency = "INR", receipt, notes }) {
  const amount = Math.round(Number(amountPaise));
  if (!Number.isInteger(amount) || amount < 100) {
    const e = new Error("amount must be an integer >= 100 paise.");
    e.status = 400;
    throw e;
  }
  try {
    return await client().orders.create({
      amount,
      currency,
      receipt: String(receipt || `rcpt_${Date.now()}`).slice(0, 40),
      notes: notes || {},
      payment_capture: 1,
    });
  } catch (err) {
    const msg = redact((err && (err.error?.description || err.message)) || String(err));
    console.error("[razorpay] createOrder failed:", msg);
    const e = new Error("Could not create the payment order.");
    e.status = 502;
    throw e;
  }
}

/** Fetch an order back from Razorpay (authoritative amount / notes / status). */
export async function fetchOrder(orderId) {
  try {
    return await client().orders.fetch(String(orderId));
  } catch (err) {
    console.error("[razorpay] fetchOrder failed:", redact((err && err.message) || String(err)));
    return null;
  }
}

/**
 * Verify the one-time checkout callback signature.
 * HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET) === razorpay_signature
 */
export function verifyPaymentSignature({ orderId, paymentId, signature }) {
  return hmacEquals(`${orderId}|${paymentId}`, signature);
}

// ── Refunds (AutoApply unused-credit refunds) ─────────────────────
/**
 * Refund part (or all) of a captured payment. `amountPaise` integer >= 100.
 * `notes` should carry our batch id so a retry can find an earlier refund.
 * Throws (status 502) on failure so the caller can retry later.
 */
export async function refundPayment(paymentId, { amountPaise, notes, receipt } = {}) {
  const amount = Math.round(Number(amountPaise));
  if (!paymentId || !Number.isInteger(amount) || amount < 100) {
    const e = new Error("refund needs a payment id and an amount >= 100 paise.");
    e.status = 400;
    throw e;
  }
  try {
    return await client().payments.refund(String(paymentId), {
      amount,
      speed: "normal",
      notes: notes || {},
      ...(receipt ? { receipt: String(receipt).slice(0, 40) } : {}),
    });
  } catch (err) {
    const msg = redact((err && (err.error?.description || err.message)) || String(err));
    console.error("[razorpay] refund failed:", msg);
    const e = new Error("Could not create the refund.");
    e.status = 502;
    throw e;
  }
}

/** List refunds already made on a payment ([] on failure). */
export async function listRefunds(paymentId) {
  try {
    const r = await client().payments.fetchMultipleRefund(String(paymentId), { count: 100 });
    return (r && Array.isArray(r.items) && r.items) || [];
  } catch (err) {
    console.error("[razorpay] listRefunds failed:", redact((err && err.message) || String(err)));
    return null;
  }
}

// ── Subscriptions ─────────────────────────────────────────────────
// Recurring billing against pre-created Razorpay Plans. Env:
//   RAZORPAY_SUBSCRIPTIONS_ENABLED=true            (kill switch, default OFF)
//   RAZORPAY_PLAN_{PRO,MAX}_{MONTHLY,YEARLY}       INR plans (match price_inr)
//   RAZORPAY_PLAN_{PRO,MAX}_{MONTHLY,YEARLY}_USD   USD plans (match price)
//   RAZORPAY_LEGACY_PLAN_IDS                       retired plan ids that still renew, e.g.
//     plan_x=pro:monthly:INR,plan_y=pro:yearly:INR (existing subscribers keep plan + price)
//   RAZORPAY_WEBHOOK_SECRET
// Each plan must be created in the Razorpay dashboard (Subscriptions -> Plans)
// in the matching currency, period and amount from config/tiers.js.

export const CURRENCIES = ["INR", "USD"];

function planEnvName(plan, period, currency = "INR") {
  const base = `RAZORPAY_PLAN_${String(plan).toUpperCase()}_${String(period).toUpperCase()}`;
  return currency === "USD" ? `${base}_USD` : base;
}

const PLAN_KEYS = [
  ["pro", "monthly"],
  ["pro", "yearly"],
  ["max", "monthly"],
  ["max", "yearly"],
];

/** Razorpay plan id for (plan, period, currency), or null. */
export function planId(plan, period, currency = "INR", env = process.env) {
  return env[planEnvName(plan, period, currency)] || null;
}

let _legacyRaw = null;
let _legacyMap = new Map();

/**
 * RAZORPAY_LEGACY_PLAN_IDS -> Map(plan id -> { plan, period, currency }). Plan ids that are no longer sold but
 * still bill existing subscribers. Bad entries are skipped and logged once (they must never break a webhook).
 */
export function legacyPlanIds(env = process.env) {
  const raw = String(env.RAZORPAY_LEGACY_PLAN_IDS || "");
  if (raw === _legacyRaw) return _legacyMap;
  const map = new Map();
  for (const part of raw.split(",")) {
    const entry = part.trim();
    if (!entry) continue;
    const [id, target = ""] = entry.split("=").map((x) => x.trim());
    const [plan, period, currency = "INR"] = target.split(":").map((x) => x.trim());
    const cur = currency.toUpperCase();
    if (!id || !PLAN_KEYS.some(([p, per]) => p === plan && per === period) || !CURRENCIES.includes(cur)) {
      console.error("[razorpay] RAZORPAY_LEGACY_PLAN_IDS: ignored a bad entry (expected plan_x=pro:monthly:INR)");
      continue;
    }
    map.set(id, { plan, period, currency: cur });
  }
  _legacyRaw = raw;
  _legacyMap = map;
  return map;
}

/** Reverse lookup: Razorpay plan id (sold now, or legacy) -> { plan, period, currency } (or null). */
export function planFromRazorpayPlanId(rzpPlanId, env = process.env) {
  if (!rzpPlanId) return null;
  for (const currency of CURRENCIES) {
    for (const [plan, period] of PLAN_KEYS) {
      if (env[planEnvName(plan, period, currency)] === rzpPlanId) return { plan, period, currency };
    }
  }
  const legacy = legacyPlanIds(env).get(String(rzpPlanId));
  return legacy ? { ...legacy } : null;
}

// ── Plan price guard ──────────────────────────────────────────────
// The amount charged is fixed inside the Razorpay plan; the amount shown comes from config/tiers.js. Checkout is
// refused unless both agree, so nobody is ever charged a different amount than the one displayed.

/** Fetch a Razorpay plan ({ period, interval, item: { amount, currency } }), or null. */
export async function fetchPlan(rzpPlanId) {
  try {
    return await client().plans.fetch(String(rzpPlanId));
  } catch (err) {
    console.error("[razorpay] fetchPlan failed:", redact((err && (err.error?.description || err.message)) || String(err)));
    return null;
  }
}

const PLAN_TTL_MS = 6 * 60 * 60 * 1000;
const withTimeout = (p, ms) => {
  let t;
  return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(null), ms); })]).finally(() => clearTimeout(t));
};

/**
 * Cached plan prices. A plan is immutable at Razorpay, so a found price is kept for 6 hours; a failed lookup is
 * not cached for checkout. `fetchPlan` is injectable for tests.
 */
export function createPlanPrices({ fetch = fetchPlan, now = () => Date.now(), timeoutMs = 8000, missMs = 60_000 } = {}) {
  const cache = new Map(); // id -> { price, exp }
  const misses = new Map(); // id -> exp (display lookups only)

  async function lookup(id, ms) {
    const hit = cache.get(id);
    if (hit && hit.exp > now()) return hit.price;
    const plan = await withTimeout(Promise.resolve(fetch(id)).catch(() => null), ms);
    const amount = Number(plan && plan.item && plan.item.amount);
    if (!Number.isInteger(amount) || amount <= 0) return null;
    const every = Number(plan.interval) || 1;
    const period =
      (plan.period === "monthly" && every === 1) ? "monthly"
      : (plan.period === "yearly" && every === 1) || (plan.period === "monthly" && every === 12) ? "yearly"
      : `${every}x${plan.period}`;
    const price = { amount, currency: String(plan.item.currency || "").toUpperCase(), period };
    cache.set(id, { price, exp: now() + PLAN_TTL_MS });
    return price;
  }

  /** What a plan id really charges, for display: { amount, currency, period } or null (unknown). Never throws. */
  async function planPrice(id) {
    if (!id || (misses.get(id) || 0) > now()) return null;
    const p = await lookup(String(id), 2500);
    if (!p) misses.set(String(id), now() + missMs);
    return p;
  }

  /** Throws unless Razorpay charges exactly `amount` `currency` per `period` for this plan id. Fails closed. */
  async function assertPlanPrice({ planIdValue, amount, currency, period }) {
    const p = await lookup(String(planIdValue), timeoutMs);
    if (!p) {
      console.error(`[razorpay] plan price could not be checked (${period} ${currency}); checkout refused`);
      throw Object.assign(new Error("price_unverified"), { status: 503, code: "price_unverified" });
    }
    if (p.amount !== amount || p.currency !== currency || p.period !== period) {
      console.error(
        `[razorpay] PLAN PRICE MISMATCH for ${planIdValue}: Razorpay charges ${p.amount} ${p.currency} ${p.period}, the site shows ${amount} ${currency} ${period}; checkout refused`,
      );
      throw Object.assign(new Error("price_mismatch"), { status: 409, code: "price_mismatch" });
    }
    return p;
  }

  return { planPrice, assertPlanPrice };
}

const _planPrices = createPlanPrices();
export const planPrice = _planPrices.planPrice;
export const assertPlanPrice = _planPrices.assertPlanPrice;

/**
 * The price the browser had on screen ({ amount, currency }, optional) must be the one we are about to charge:
 * a tab left open across a price change is refused instead of being charged the new amount.
 */
export function assertShownPrice(shown, { amount, currency }) {
  if (shown === undefined || shown === null) return;
  if (Number(shown.amount) !== amount || String(shown.currency) !== currency) {
    throw Object.assign(new Error("price_changed"), { status: 409, code: "price_changed" });
  }
}

/** The kill switch alone (RAZORPAY_SUBSCRIPTIONS_ENABLED). */
export function subscriptionsEnabled(env = process.env) {
  return /^(1|true|yes|on)$/i.test((env.RAZORPAY_SUBSCRIPTIONS_ENABLED || "").trim());
}

/**
 * True only when the kill switch is on AND the key pair + all four plan ids for
 * `currency` are present. When false the pricing page shows "coming soon";
 * there is NO fallback to one-time payments for plans.
 */
export function subscriptionsConfigured(currency = "INR", env = process.env) {
  return (
    subscriptionsEnabled(env) &&
    !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) &&
    PLAN_KEYS.every(([p, per]) => !!env[planEnvName(p, per, currency)])
  );
}

/** Create a Razorpay customer. `notes` may carry our user_id. */
export async function createCustomer({ name, email, notes }) {
  try {
    return await client().customers.create({
      name: name || email || "Vloombox user",
      email: email || undefined,
      fail_existing: 0, // return the existing customer instead of erroring
      notes: notes || {},
    });
  } catch (err) {
    console.error("[razorpay] createCustomer failed:", redact((err && (err.error?.description || err.message)) || String(err)));
    const e = new Error("Could not create the billing customer.");
    e.status = 502;
    throw e;
  }
}

/**
 * Create a subscription against a plan id.
 * @returns the Razorpay subscription object ({ id, status, short_url, ... }).
 */
export async function createSubscription({ planIdValue, customerId, totalCount, notes }) {
  if (!planIdValue) {
    const e = new Error("plan is not configured.");
    e.status = 400;
    throw e;
  }
  try {
    return await client().subscriptions.create({
      plan_id: planIdValue,
      customer_id: customerId || undefined,
      total_count: totalCount || 120, // ~10 yrs of monthly / plenty of yearly cycles
      quantity: 1,
      customer_notify: 1,
      notes: notes || {},
    });
  } catch (err) {
    console.error("[razorpay] createSubscription failed:", redact((err && (err.error?.description || err.message)) || String(err)));
    const e = new Error("Could not start the subscription.");
    e.status = 502;
    throw e;
  }
}

/**
 * Cancel a subscription. cancelAtCycleEnd=true keeps it running (and the user
 * paid-for) until the end of the current cycle, then stops renewals.
 * Throws "already_cancelled" (409) only when Razorpay's own record says it has ended: its error texts do not tell
 * ("Subscription cannot be cancelled since no billing cycle is going on" is still a live subscription).
 */
export async function cancelSubscription(subscriptionId, cancelAtCycleEnd = true, { api } = {}) {
  try {
    return await (api || client()).subscriptions.cancel(String(subscriptionId), cancelAtCycleEnd ? 1 : 0);
  } catch (err) {
    const desc = (err && (err.error?.description || err.message)) || String(err);
    console.error("[razorpay] cancelSubscription failed:", redact(desc));
    const live = await fetchSubscription(subscriptionId, { api });
    const ended = !!live && ["cancelled", "completed", "expired"].includes(String(live.status));
    const e = new Error(ended ? "already_cancelled" : "Could not cancel the subscription.");
    e.status = ended ? 409 : 502;
    throw e;
  }
}

/**
 * Schedule a plan change at the end of the current cycle (Razorpay update).
 * Razorpay may refuse (e.g. UPI mandates, different period); callers surface that.
 */
export async function scheduleSubscriptionPlanChange(subscriptionId, newPlanId) {
  try {
    return await client().subscriptions.update(String(subscriptionId), {
      plan_id: newPlanId,
      schedule_change_at: "cycle_end",
      customer_notify: 1,
    });
  } catch (err) {
    console.error("[razorpay] planChange failed:", redact((err && (err.error?.description || err.message)) || String(err)));
    const e = new Error("change_unsupported");
    e.status = 409;
    throw e;
  }
}

/** Fetch an invoice (used to map a payment.failed back to its subscription). */
export async function fetchInvoice(invoiceId) {
  try {
    return await client().invoices.fetch(String(invoiceId));
  } catch (err) {
    console.error("[razorpay] fetchInvoice failed:", redact((err && err.message) || String(err)));
    return null;
  }
}

export async function fetchSubscription(subscriptionId, { api } = {}) {
  try {
    return await (api || client()).subscriptions.fetch(String(subscriptionId));
  } catch (err) {
    console.error("[razorpay] fetchSubscription failed:", redact((err && err.message) || String(err)));
    return null;
  }
}

/**
 * Verify the Checkout success callback for a subscription:
 * HMAC-SHA256(payment_id + "|" + subscription_id, KEY_SECRET) === signature
 */
export function verifySubscriptionSignature({ paymentId, subscriptionId, signature }) {
  return hmacEquals(`${paymentId}|${subscriptionId}`, signature);
}

/** Verify an inbound webhook body against RAZORPAY_WEBHOOK_SECRET. */
export function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !signature || !rawBody) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody);
  try {
    return Razorpay.validateWebhookSignature(body, String(signature), secret);
  } catch {
    return hmacEquals(body, signature, secret);
  }
}

// ── internal ──────────────────────────────────────────────────────
function hmacEquals(payload, signature, secret) {
  const key = secret || process.env.RAZORPAY_KEY_SECRET;
  if (!payload || !signature || !key) return false;
  const expected = crypto.createHmac("sha256", key).update(payload).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
