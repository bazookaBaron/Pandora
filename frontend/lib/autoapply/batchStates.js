/**
 * Plain-language state of a batch, why it stopped, and how to restart it (sql/58_batch_states.sql).
 *
 *   batchState(batch) -> { label, credits_left, why, can_restart }   (pure; shown on the batch card and page)
 *   restartBatch(...)  -> POST /batches/:id/restart: a stopped batch with credits left goes back to 'shortlisting'
 *                         with a fresh 30-day validity; the scheduler picks it up on its next pass.
 *
 * closed_reason values are written by the scheduler / aa_wallet_close_batch (cloud_hunter/saas/scheduler.py).
 */
import { AAError } from "./orders.js";
import { assertActivePlan, getWallet, walletRates } from "./wallet.js";

/** States a user can restart from (with credits left). */
export const RESTARTABLE = ["finished_partial", "waiting_supply", "waiting_profile", "expired"];
export const RESTART_VALID_DAYS = 30;

const LABEL = {
  pending_payment: "Waiting for payment",
  paid: "Starting",
  shortlisting: "Picking jobs",
  review: "Starting",
  running: "Running",
  paused: "Paused",
  waiting_supply: "Waiting for new jobs",
  waiting_profile: "Needs your details",
  waiting_funds: "Wallet empty",
  completed: "Finished",
  finished_partial: "Stopped early",
  expired: "Expired",
  cancelled: "Stopped",
  refund_due: "Refund in progress",
  refunding: "Refund in progress",
  refunded: "Refunded",
};

/** closed_reason -> one friendly sentence. Unknown or missing reasons give null (the UI then says nothing extra). */
const WHY = {
  idle: "Nothing moved for 2 days, so we stopped it.",
  no_new_matches_48h: "We found no new matching jobs for 2 days.",
  no_new_matches_exhausted: "We ran out of matching jobs, even after widening the search.",
  waiting_supply_72h: "We waited 3 days for new matching jobs and none came.",
  // batches with their own titles stay open for 30 days (the applier writes these)
  no_new_matches_30d: "We found no new matching jobs for 30 days.",
  waiting_supply_30d: "We waited 30 days for new matching jobs and none came.",
  waiting_profile_72h: "We waited 3 days for you to finish your profile.",
  batch_expired: "This run reached its end date.",
  batch_cancelled: "You stopped this run.",
  converted_to_wallet: "The unused credits were moved to your wallet.",
  refund_blocked: "You stopped this run.",
  cart_done: "We finished with every job you picked. Jobs we could not send were not charged.",
};

export function closedReasonText(reason) {
  return (reason && WHY[reason]) || null;
}

export function creditsLeft(batch) {
  return Math.max(0, (Number(batch && batch.credits_total) || 0) - (Number(batch && batch.credits_used) || 0));
}

export function canRestart(batch) {
  return !!batch && !batch.cart_request && RESTARTABLE.includes(batch.status) && creditsLeft(batch) > 0;
}

export function batchState(batch) {
  const b = batch || {};
  const st = b.status;
  const stopped = ["finished_partial", "expired", "cancelled", "completed"].includes(st);
  return {
    label: b.closed_reason === "cart_done" ? LABEL.completed : LABEL[st] || String(st || ""),
    credits_left: creditsLeft(b),
    why: stopped || st === "waiting_supply" || st === "waiting_profile" ? closedReasonText(b.closed_reason) : null,
    can_restart: canRestart(b),
  };
}

/** The cheapest application of this batch: one at the service rate (a wallet batch spans both kinds). */
export function cheapestRatePaise(batch) {
  const r = walletRates();
  const own = [batch.rate_service_paise, batch.rate_paise].map(Number).filter((n) => n > 0);
  return own.length ? Math.min(...own) : r.service;
}

/**
 * Restart a stopped batch of `userId`. `batch` is the owner-checked row. Wallet batches need an active Pro/Max plan
 * and a balance of at least one application; legacy pack batches (rate_paise NULL) only need the credits left.
 * The status flip is conditional on the status read, so a double click or a race can not restart twice.
 */
export async function restartBatch({ db, requiresActivePlan, getUserPlan, userId, batch, now = new Date() }) {
  if (batch.cart_request) throw new AAError(409, "cart_batch", "This run was for jobs you picked. Add the ones you still want to your cart and start again.");
  if (!RESTARTABLE.includes(batch.status)) {
    throw new AAError(409, "invalid_state", `This run is '${batch.status}'; it can be restarted only from: ${RESTARTABLE.join(", ")}.`);
  }
  if (creditsLeft(batch) <= 0) throw new AAError(409, "nothing_left", "All applications of this run are already used.");
  if (batch.rate_paise != null) {
    await assertActivePlan({ requiresActivePlan, getUserPlan }, userId);
    const need = cheapestRatePaise(batch);
    const { balance_paise: balance } = await getWallet(db, userId);
    if (balance < need) {
      const e = new AAError(402, "insufficient_balance", `Add at least ₹${Math.ceil((need - balance) / 100)} to your wallet to restart this run.`);
      e.extra = { balance_paise: balance, needed_paise: need, shortfall_paise: need - balance };
      throw e;
    }
  }
  const patch = {
    status: "shortlisting",
    expires_at: new Date(now.getTime() + RESTART_VALID_DAYS * 24 * 3600 * 1000).toISOString(),
    closed_at: null,
    closed_reason: null,
    idle_since: null,
    restarted_at: now.toISOString(),
    waiting_detail: null,
    funds_notified_at: null,
    cancel_requested_at: null,
  };
  const { data, error } = await db.from("aa_batches").update(patch).eq("id", batch.id).eq("user_id", userId).eq("status", batch.status).select("*");
  if (error) throw error;
  if (!data || !data[0]) throw new AAError(409, "invalid_state", "This run changed meanwhile; reload and retry.");
  return data[0];
}
