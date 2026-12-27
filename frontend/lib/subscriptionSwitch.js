/**
 * Safe replacement of a user's subscriptions row (one row per user, dependencies injected).
 *
 * A row that points at a Razorpay subscription (sub_...) must never be overwritten while that subscription can
 * still charge: the webhook finds rows by subscription id, so the user would be billed with no access. Every path
 * that replaces a row (checkout, coupon, legacy order, webhook recovery) goes through checkBeforeReplacing().
 *
 * `rz` = { fetchSubscription(id) -> object|null, cancelSubscription(id, atCycleEnd) } (services/razorpay.js).
 */
import { effectivePlanFromRow } from "./entitlements.js";
import { reduceSubscriptionEvent } from "./subscriptionEvents.js";

const ENDED = new Set(["cancelled", "completed", "expired"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const statusOf = (sub) => String((sub && sub.status) || "").toLowerCase();
const recurringId = (row) => {
  const id = String((row && row.provider_subscription_id) || "");
  return id.startsWith("sub_") ? id : null;
};

const RETRY = {
  ok: false,
  status: 503,
  error: "subscription_lookup_failed",
  retryable: true,
  message: "We could not check your previous subscription with the payment provider. You have not been charged. Please try again in a minute.",
};
const PROCESSING = {
  ok: false,
  status: 409,
  error: "subscription_processing",
  message: "Your previous payment is still being processed. Please check again in a few minutes.",
};

/** One subscriptions row. A database error THROWS: "could not read" must never be taken for "no row". */
export async function loadSubscription(db, column, value) {
  const { data, error } = await db.from("subscriptions").select("*").eq(column, value).maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * May this row be replaced? Ends an old subscription that no longer gives access (unpaid checkout, halted, past
 * grace) so it cannot charge later. Never ends one that gives access, or that Razorpay says is being paid.
 * @returns {Promise<{ok:true, reuse?:object} | {ok:false, status:number, error:string, message:string, retryable?:boolean}>}
 *   reuse = the still unpaid Razorpay subscription for `reusePlanId`, to open again instead of making a new one
 */
export async function checkBeforeReplacing(row, rz, { reusePlanId = null } = {}) {
  if (row && effectivePlanFromRow(row) !== "free") {
    return { ok: false, status: 409, error: "already_subscribed", message: "You already have an active plan." };
  }
  const id = recurringId(row);
  // status 'cancelled' is only ever written from Razorpay's own cancelled / completed events.
  if (!id || row.status === "cancelled") return { ok: true };

  const live = await rz.fetchSubscription(id);
  if (!live) return RETRY;
  const status = statusOf(live);
  if (ENDED.has(status)) return { ok: true };
  if (status === "authenticated" || status === "active") {
    if (row.status !== "created") console.error(`[subscriptions] ALERT: ${id} is ${status} at Razorpay but the stored row (${row.status}) gives no access`);
    return PROCESSING;
  }
  if (status === "created" && reusePlanId && live.plan_id === reusePlanId) return { ok: true, reuse: live };
  try {
    await rz.cancelSubscription(id, false);
  } catch (e) {
    if (!(e && e.message === "already_cancelled")) return RETRY;
  }
  return { ok: true };
}

/**
 * The user asked to stop paying. A running subscription stops at the end of the paid cycle; one with no running
 * cycle (failed renewal, halted, unpaid) has no cycle end to wait for and stops now. Throws if it is still live.
 */
export async function stopRenewal(subId, rz) {
  const live = await rz.fetchSubscription(subId);
  const status = statusOf(live);
  if (ENDED.has(status)) return;
  if (status === "authenticated") throw Object.assign(new Error(PROCESSING.message), { status: 409, code: PROCESSING.error });
  try {
    await rz.cancelSubscription(subId, !live || status === "active");
  } catch (e) {
    if (!(e && e.message === "already_cancelled")) throw e;
  }
}

/** Run `fn` after any earlier call for the same user has finished (double clicks, two tabs, webhook vs checkout). */
const queues = new Map();
export async function withUserLock(userId, fn) {
  const prev = queues.get(userId) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(() => {}, () => {});
  queues.set(userId, tail);
  try {
    return await run;
  } finally {
    if (queues.get(userId) === tail) queues.delete(userId);
  }
}

/** Fields of a previous subscription that must not leak into the row that replaces it. */
export const CLEAN_ROW = Object.freeze({
  current_period_end: null,
  cancel_at_period_end: false,
  cancelled_at: null,
  grace_until: null,
  pending_plan: null,
  last_event_at: null,
  admin_grant: false,
  provider_plan_id: null,
  subscription_short_url: null,
});

/**
 * A paid event (activated / charged) for a subscription no row points at: somebody is paying without access.
 * Always logs an ALERT. Puts the subscription back on the user's row when that is safe: Razorpay itself says it is
 * active, notes.user_id names the user, and the row they have now gives no access and holds nothing being paid.
 * Throws on anything worth a webhook retry (database or Razorpay not reachable).
 * @returns {Promise<{recovered:boolean, reason?:string, userId?:string, audit?:object|null}>}
 */
export async function recoverPaidSubscription({ db, rz, subId, event, payment = null, eventCreatedMs = null, resolvePlan, now = Date.now() }) {
  const alert = (reason, userId = null) => {
    console.error(`[rzp-webhook] ALERT: ${event} for ${subId} (user ${userId || "unknown"}) matches no subscription row; not recovered: ${reason}`);
    return { recovered: false, reason };
  };
  const live = await rz.fetchSubscription(subId);
  if (!live) throw new Error(`${event} ${subId}: no matching row and Razorpay could not be reached`);
  const userId = String((live.notes && live.notes.user_id) || "");
  if (!UUID_RE.test(userId)) return alert("no user id in notes");
  if (statusOf(live) !== "active") return alert(`status is ${statusOf(live)}`, userId);
  if (!resolvePlan(live.plan_id)) return alert("unknown plan id", userId);
  if (!(Number(live.current_end) * 1000 > now)) return alert("no paid period left", userId);

  return withUserLock(userId, async () => {
    const current = await loadSubscription(db, "user_id", userId);
    if (!current || current.provider_subscription_id !== subId) {
      const check = await checkBeforeReplacing(current, rz);
      if (!check.ok && check.retryable) throw new Error(`${event} ${subId}: ${check.error}`);
      if (!check.ok) return alert(check.error, userId);
    }
    const base = {
      ...CLEAN_ROW,
      user_id: userId,
      plan: resolvePlan(live.plan_id).plan,
      status: "created",
      provider: "razorpay",
      provider_subscription_id: subId,
      subscription_short_url: live.short_url || null,
    };
    const r = reduceSubscriptionEvent({ event, entity: live, payment, subscriptionId: subId, stored: base, eventCreatedMs, resolvePlan, now });
    if (r.action !== "patch") return alert(r.reason, userId);
    const { error } = await db.from("subscriptions").upsert({ ...base, ...r.patch }, { onConflict: "user_id" });
    if (error && error.code === "23503") return alert("the account no longer exists", userId);
    if (error) throw error;
    console.error(`[rzp-webhook] ALERT: ${event} for ${subId} matched no row; access restored for user ${userId}`);
    return { recovered: true, userId, audit: r.audit || null };
  });
}
