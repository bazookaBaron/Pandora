/**
 * The Auto Apply cart (sql/84_apply_cart.sql, routes/cart.js): which jobs may go in, and starting them as one batch.
 *
 * Everything is decided here from the live job file (lib/jobsIndex.js) and the user's own tasks, never from what the browser
 * sends. The rules are checked when a job is added, whenever the cart is shown, and again at start. The scheduler
 * (cloud_hunter/saas/cart.py in AutoJobApplier) checks once more before it makes a task.
 */
import { createHash } from "node:crypto";
import { AUTO_APPLY, applicationPricePaise } from "../config/tiers.js";
import { applyCountryOf, market } from "./autoapply/applyCountry.js";
import { forwardState } from "./autoapply/emailForward.js";
import { healthView } from "./autoapply/health.js";
import { autoApplyRequiresPlan, monthPurchased } from "./autoapply/limits.js";
import { AAError } from "./autoapply/orders.js";
import { profileReadiness } from "./autoapply/profileGate.js";
import { assertActivePlan, getWallet, startError, walletRates } from "./autoapply/wallet.js";
import { fetchAll } from "./market.js";

/** One cart is one batch. */
export const CART_MAX = AUTO_APPLY.wallet.max_size;

/** The applier only hands these back to the user (cloud_hunter/portals/{tcs,infosys,cognizant}_apply.py). Kept out also when JOBS_AUTO_APPLY_SOURCES names them. */
export const MANUAL_SOURCES = new Set(["tcs", "infosys", "cognizant"]);

export const REASONS = {
  closed: "This job is closed.",
  unsupported_board: "Auto Apply can not fill in this company's application form yet. Apply on its site.",
  country_not_allowed: "This job is outside the country you apply in.",
  already_applied: "You already applied to this job.",
  in_batch: "This job is already in one of your runs.",
  tried_before: "We already tried this job for you.",
  duplicate: "This is the same job as another one in your cart.",
  cart_full: `Your cart is full. It holds ${CART_MAX} jobs.`,
};

export const cartEnabled = (env = process.env) => env.APPLY_CART_ENABLED === "1" && env.AUTOAPPLY_ENABLED === "1";

const OPEN_TASK = new Set(["shortlisted", "queued", "claimed", "running", "waiting_code", "submitting", "needs_you"]);
const OPEN_BATCH = ["paid", "shortlisting", "review", "running", "paused", "waiting_supply", "waiting_funds", "waiting_profile"];
const APPLIED = new Set(["done_by_user", "already_applied_on_site", "unverified_submission"]);
// same rule as repick_sql in cloud_hunter/saas/scheduler.py
const REPICK = new Set(["job_closed", "unsupported_flow", "page_not_ready"]);
const REPICK_AFTER_MS = 24 * 3600_000;
const REPICK_MAX = 2;

/** Why an existing task of this user keeps the job out of the cart; null when it may be tried (again). */
export function taskReason(t, now = Date.now()) {
  if (t.status === "applied") return "already_applied";
  if (OPEN_TASK.has(t.status)) return "in_batch";
  const ev = t.evidence || {};
  if (t.status === "cancelled" || t.status === "removed") return t.reason_code === "verify_submission" || ev.submit_pressed ? "already_applied" : null;
  if (APPLIED.has(t.reason_code)) return "already_applied";
  const again = REPICK.has(t.reason_code) && now - Date.parse(t.updated_at) > REPICK_AFTER_MS && (Number(ev.repicks) || 0) < REPICK_MAX;
  return again ? null : "tried_before";
}

const keyOf = (url) => createHash("sha256").update(url).digest("hex").slice(0, 16);

/** What this user already has for these jobs: Map(job key -> reason). The same advert can be stored under two job_keys, so also by address. */
async function takenJobs(db, userId, jobs, now) {
  const wanted = new Set(jobs.map((j) => j.key));
  const taken = new Map();
  if (!wanted.size) return taken;
  const tasks = await fetchAll(() => db.from("aa_tasks").select("job_key, status, reason_code, updated_at, evidence").eq("user_id", userId).order("job_key"));
  const byAddress = new Map();
  const urls = [...new Set(jobs.map((j) => j.url))];
  for (let i = 0; tasks.length && i < urls.length; i += 20) {       // addresses travel in the request line: a few at a time
    const { data, error } = await db.from("aa_jobs").select("job_key, url").in("url", urls.slice(i, i + 20));
    if (error) throw error;
    for (const r of data || []) byAddress.set(r.job_key, keyOf(r.url));
  }
  const rank = { already_applied: 3, in_batch: 2, tried_before: 1 };
  const note = (key, reason) => { if (reason && (rank[reason] > (rank[taken.get(key)] || 0))) taken.set(key, reason); };
  for (const t of tasks) {
    const key = byAddress.get(t.job_key) || String(t.job_key).split(":").pop().slice(0, 16);
    if (wanted.has(key)) note(key, taskReason(t, now));
  }
  // chosen in an earlier cart, and the scheduler has not made the task yet
  const waiting = await fetchAll(() => db.from("aa_batch_jobs").select("key, batch_id").eq("user_id", userId).eq("state", "new").order("key"));
  const mine = waiting.filter((w) => wanted.has(w.key));
  if (mine.length) {
    const { data, error } = await db.from("aa_batches").select("id").eq("user_id", userId).in("status", OPEN_BATCH);
    if (error) throw error;
    const open = new Set((data || []).map((b) => b.id));
    for (const w of mine) if (open.has(w.batch_id)) note(w.key, "in_batch");
  }
  return taken;
}

/** The country the user applies in, and the rows needed for the rest of the setup. */
async function loadUser(db, userId) {
  const [prof, ans, person] = await Promise.all([
    db.from("aa_profiles").select("*").eq("user_id", userId).maybeSingle(),
    db.from("aa_answers").select("question_key, answer").eq("user_id", userId),
    db.from("profiles").select("country").eq("id", userId).maybeSingle(),
  ]);
  if (prof.error) throw prof.error;
  if (ans.error) throw ans.error;
  const answers = Object.fromEntries((ans.data || []).map((r) => [r.question_key, r.answer]));
  return { prof: prof.data || null, answers, country: applyCountryOf(prof.data?.prefs, answers, person.data?.country) };
}

/** jobs: rows of the live file (null = left the file), in the order of `keys` -> [reason | null]. */
async function judge({ db, userId, jobs, country, now }) {
  const taken = await takenJobs(db, userId, jobs.filter(Boolean), now.getTime());
  const seen = new Set();
  return jobs.map((j) => {
    if (!j || !j.url) return "closed";
    if (seen.has(j.key)) return "duplicate";
    seen.add(j.key);
    if (!j.auto_apply || MANUAL_SOURCES.has(j.source)) return "unsupported_board";
    if (taken.has(j.key)) return taken.get(j.key);
    return market(j.country) === country ? null : "country_not_allowed";
  });
}

/** Has the scheduler said, in its last passes, that it knows cart batches (stats.cart_ready)? An older one would fill the batch with other jobs. */
async function applierReady(db, now) {
  const { data, error } = await db.from("aa_health").select("component, last_seen, status, stats").eq("component", "scheduler").maybeSingle();
  if (error) throw error;
  return !!data?.stats?.cart_ready && !healthView(data, now).stale;
}

const COLS = "key, url, title, company, company_slug, location, country, source, posted_at, added_at";
async function cartRows(db, userId) {
  const { data, error } = await db.from("apply_cart").select(COLS).eq("user_id", userId).order("added_at").order("key").limit(CART_MAX * 2);
  if (error) throw error;
  return data || [];
}

/** Changes when a job is added or removed. One batch can be started per value (sql/84), so a double click starts one. */
export const cartVersion = (userId, rows) =>
  createHash("sha256").update(JSON.stringify([userId, ...rows.map((r) => `${r.key}@${r.added_at}`).sort()])).digest("hex").slice(0, 32);

/** The cart as it is now: every job checked against the live file. ask(keys) -> rows of the file. */
export async function readCart({ db, ask, userId, now = new Date(), user = null }) {
  const [rows, u] = await Promise.all([cartRows(db, userId), user || loadUser(db, userId)]);
  const reasons = await judge({ db, userId, jobs: rows.length ? await ask(rows.map((r) => r.key)) : [], country: u.country, now });
  const items = rows.map((r, i) => ({ ...r, ready: !reasons[i], reason: reasons[i], message: reasons[i] ? REASONS[reasons[i]] : null }));
  return { items, user: u, version: cartVersion(userId, rows) };
}

/** Add up to CART_MAX jobs -> { added: [item], skipped: [{ key, code, message }], count }. A job already in the cart counts as added. */
export async function addToCart({ db, ask, userId, keys, now = new Date() }) {
  const [rows, u] = await Promise.all([cartRows(db, userId), loadUser(db, userId)]);
  const jobs = await ask(keys);
  const reasons = await judge({ db, userId, jobs, country: u.country, now });
  const have = new Map(rows.map((r) => [r.key, r]));
  const added = [];
  const skipped = [];
  const fresh = [];
  jobs.forEach((j, i) => {
    let code = reasons[i];
    if (!code && have.has(j.key)) return added.push(have.get(j.key));
    if (!code && rows.length + fresh.length >= CART_MAX) code = "cart_full";
    if (code) return skipped.push({ key: keys[i], code, message: REASONS[code] });
    fresh.push({
      user_id: userId, key: j.key, url: j.url, title: String(j.title).slice(0, 500), company: j.company ?? null, company_slug: j.company_slug ?? null,
      location: j.location ?? null, country: j.country ?? null, source: j.source, posted_at: j.date_is_exact ? j.posted_at : null, added_at: now.toISOString(),
    });
  });
  if (fresh.length) {
    const { error } = await db.from("apply_cart").upsert(fresh, { onConflict: "user_id,key", ignoreDuplicates: true });
    if (error) throw error;
    added.push(...fresh.map(({ user_id: _u, ...item }) => item));
  }
  return { added, skipped, count: rows.length + fresh.length };
}

/** What a start would do now: how many jobs, the price, the wallet, the limits and what is still missing. */
export async function quoteCart({ db, ask, env, planGate, cf = null, userId, loginEmail = null, now = new Date() }) {
  const { items, user, version } = await readCart({ db, ask, userId, now });
  const [wallet, purchased, plan, applier] = await Promise.all([
    getWallet(db, userId),
    monthPurchased(db, userId, now),
    assertActivePlan(planGate, userId).then(() => true, (e) => { if (e instanceof AAError) return false; throw e; }),
    applierReady(db, now),
  ]);
  const ready = items.filter((i) => i.ready).slice(0, CART_MAX);
  const each = applicationPricePaise();
  const total = ready.length * each;
  const monthLeft = Math.max(0, AUTO_APPLY.monthly_cap - purchased);
  const missing = [];
  if (!plan) missing.push({ key: "plan", label: "An active Pro or Max plan", fix: "/pricing", required: true });
  for (const m of profileReadiness(user.prof || {}, user.answers).missing) missing.push({ ...m, required: true });
  const forward = forwardState(user.prof, { enabled: !!cf, loginEmail }).status;
  if (forward === "none" || forward === "pending") {
    missing.push({ key: "email_forwarding", label: forward === "pending" ? "Tap the link we sent to turn on email forwarding" : "Email forwarding, so replies reach your inbox", fix: "/autoapply/account?step=finish", required: false });
  }
  const perCompany = new Map();
  for (const i of ready) if (i.company) perCompany.set(i.company, (perCompany.get(i.company) || 0) + 1);

  const blockers = [];
  if (!ready.length) blockers.push("no_jobs");
  if (!applier) blockers.push("applier_not_ready");
  if (missing.some((m) => m.required)) blockers.push("setup");
  if (ready.length > monthLeft) blockers.push("monthly_cap");
  if (wallet.balance_paise < total) blockers.push("insufficient_balance");
  return {
    request_id: version,
    jobs: { in_cart: items.length, ready: ready.length, not_ready: items.length - ready.length },
    price: { each_paise: each, total_paise: total },                        // charged per submitted application, never more than total
    wallet: { ...wallet, shortfall_paise: Math.max(0, total - wallet.balance_paise) },
    limits: {
      cart_max: CART_MAX, monthly_cap: AUTO_APPLY.monthly_cap, month_left: monthLeft, daily_cap: AUTO_APPLY.daily_cap, per_company_7d: AUTO_APPLY.per_company_7d,
      slower: [...perCompany].filter(([, n]) => n > AUTO_APPLY.per_company_7d).map(([company, jobs]) => ({ company, jobs })),   // these take more than a week
    },
    requires_plan: autoApplyRequiresPlan(env),
    missing,
    blockers,
    can_start: !blockers.length,
    items,
  };
}

const conflict = (code, message, extra) => Object.assign(new AAError(409, code, message), extra ? { extra } : {});

async function batchOf(db, userId, requestId) {
  const { data, error } = await db.from("aa_batches").select("*").eq("user_id", userId).eq("cart_request", requestId).maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Start the ready jobs of the cart as one batch. `requestId` and `jobs` come from the quote the user agreed to: the same request
 * always gives the same batch, a changed cart gives 409 cart_changed, and never more jobs than quoted are started.
 * The rest of the cart stays, with its reasons. -> { batch, started, already, left: [item], wallet }
 */
export async function startCart(o) {
  const again = async () => {
    const batch = await batchOf(o.db, o.userId, o.requestId);
    return batch && { batch, already: true, started: Number(batch.credits_total) || 0, left: (await readCart(o)).items, wallet: await getWallet(o.db, o.userId) };
  };
  const before = await again();
  if (before) return before;
  try {
    return await startNew(o);
  } catch (e) {
    // a second click whose twin finished while this one was reading sees an emptied or changed cart: it gets the same batch
    const won = e instanceof AAError ? await again() : null;
    if (won) return won;
    throw e;
  }
}

async function startNew({ db, ask, planGate, userId, requestId, jobs = null, now = new Date() }) {
  if (!(await applierReady(db, now))) throw new AAError(503, "applier_not_ready", "Starting from the cart is not possible right now. Try again in a few minutes.");

  await assertActivePlan(planGate, userId);
  const { items, user, version } = await readCart({ db, ask, userId, now });
  if (!items.length) throw conflict("cart_empty", "Your cart is empty.");
  if (version !== requestId) throw conflict("cart_changed", "Your cart changed. Check it and start again.");
  if (!user.prof?.consent_at) throw new AAError(403, "consent_required", "Accept the AutoApply terms (Setup, first step) before you start.");
  const setup = profileReadiness(user.prof, user.answers);
  if (!setup.ok) throw conflict("profile_incomplete", "Finish your Auto Apply setup first.", { missing: setup.missing });
  const ready = items.filter((i) => i.ready).slice(0, CART_MAX);
  const left = items.filter((i) => !ready.includes(i));
  if (!ready.length) throw conflict("no_jobs", "None of the jobs in your cart can be sent.", { left });
  if (jobs !== null && ready.length > jobs) throw conflict("cart_changed", "Your cart changed. Check it and start again.");
  const purchased = await monthPurchased(db, userId, now);
  if (purchased + ready.length > AUTO_APPLY.monthly_cap) throw startError({ reason: "monthly_cap", purchased });

  const rates = walletRates();
  const { data, error } = await db.rpc("aa_wallet_start_batch_cart", {
    p_user: userId, p_request: requestId, p_keys: ready.map((i) => i.key), p_rate_product: rates.product, p_rate_service: rates.service,
    p_window_days: AUTO_APPLY.window_days_default, p_valid_days: AUTO_APPLY.wallet.batch_valid_days,
  });
  if (error) throw error;
  if (!data?.ok) {
    if (["cart_empty", "cart_changed"].includes(data?.reason)) throw conflict("cart_changed", "Your cart changed. Check it and start again.");
    throw startError(data || {});
  }
  const { data: batch, error: bErr } = await db.from("aa_batches").select("*").eq("id", data.batch_id).eq("user_id", userId).maybeSingle();
  if (bErr) throw bErr;
  return { batch, already: !!data.already, started: Number(batch.credits_total) || 0, left, wallet: await getWallet(db, userId) };
}

const DROPPED = {
  closed: REASONS.closed, unsupported_board: REASONS.unsupported_board, already_applied: REASONS.already_applied, in_batch: REASONS.in_batch, tried_before: REASONS.tried_before,
  duplicate: "This is the same job as another one in this run.", not_found: "We could not find this job on the company's site.", country_not_allowed: REASONS.country_not_allowed,
  batch_closed: "This run ended before we reached this job.",
};

/** The chosen jobs of one cart batch and what became of each. null = not this user's, or not a cart batch. */
export async function cartBatchJobs({ db, userId, batchId }) {
  const { data: batch, error } = await db.from("aa_batches").select("*").eq("id", batchId).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!batch?.cart_request) return null;
  const [jobs, tasks] = await Promise.all([
    db.from("aa_batch_jobs").select("key, url, title, company, location, country, source, state, reason, job_key").eq("batch_id", batchId).order("title"),
    db.from("aa_tasks").select("id, job_key, status, reason_code, submitted_at").eq("batch_id", batchId),
  ]);
  if (jobs.error) throw jobs.error;
  if (tasks.error) throw tasks.error;
  const byJob = new Map((tasks.data || []).map((t) => [t.job_key, t]));
  const ended = !OPEN_BATCH.includes(batch.status);
  return {
    batch_id: batchId,
    status: batch.status,
    jobs: (jobs.data || []).map(({ state, reason, job_key: jobKey, ...j }) => {
      const t = state === "queued" ? byJob.get(jobKey) : null;
      if (t) return { ...j, state: t.status, reason: t.reason_code || null, message: null, task_id: t.id, submitted_at: t.submitted_at || null };
      const why = state === "dropped" ? reason : ended || state === "queued" ? "batch_closed" : null;
      return { ...j, state: why ? "not_sent" : "waiting", reason: why, message: why ? DROPPED[why] || "We could not apply to this job." : null, task_id: null, submitted_at: null };
    }),
  };
}
