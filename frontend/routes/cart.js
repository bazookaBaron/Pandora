/**
 * The Auto Apply cart, mounted at /api/cart. Off until APPLY_CART_ENABLED=1 (with AUTOAPPLY_ENABLED=1 and the jobs search on);
 * 503 `not_ready` until sql/84_apply_cart.sql is applied. Everything needs sign-in. Rules: lib/applyCart.js.
 *
 *   GET    /                    the cart, every job checked again: { items: [{ key, title, ..., ready, reason, message }], count, ready, max }
 *   POST   /items/:key          add one job. 409 with the reason when it can not be added
 *   POST   /items { keys }      add several: { added, skipped: [{ key, code, message }], count, max }
 *   DELETE /items/:key          remove one
 *   DELETE /                    empty the cart
 *   GET    /quote               how many, price, wallet, limits, what is missing, request_id
 *   POST   /start { request_id, jobs }   start the ready jobs as one batch (both values from the quote). Safe to send twice
 *   GET    /batches/:id         the chosen jobs of a cart batch and what became of each
 *
 * No batch starts (503 applier_not_ready, quote.blockers) until the scheduler reports that it supports carts (aa_health, stats.cart_ready).
 * Errors: { error: { code, message } }.
 */
import express from "express";
import { CART_MAX, addToCart, cartBatchJobs, cartEnabled, quoteCart, readCart, startCart } from "../lib/applyCart.js";
import { cloudflareAddresses } from "../lib/autoapply/emailForward.js";
import { autoApplyRequiresPlan } from "../lib/autoapply/limits.js";
import { requiresActivePlan as realRequiresActivePlan } from "../lib/entitlements.js";
import { KEY_RE } from "../lib/jobsQuery.js";
import { missingTable } from "../lib/market.js";
import { withIcons } from "../lib/companyIcons.js";
import { companyNames } from "../lib/companyName.js";
import { ipKey, makeLimiter } from "../lib/rateKeys.js";
import { requireAuth as realRequireAuth } from "../lib/requireAuth.js";
import { supabaseAdmin } from "../lib/supabaseAdmin.js";

const LIMITS = { all: 240, read: 60, write: 60, start: 10 }; // per minute
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_RE = /^[0-9a-f]{32}$/;
const fail = (res, status, code, message, extra) => res.status(status).json({ error: { code, message }, ...extra });
const tooMany = { error: { code: "rate_limited", message: "Too many requests. Wait a minute and try again." } };
// the function or the column of sql/84 is missing (missingTable covers tables)
const notApplied = (e) => missingTable(e) || ["42703", "42883", "PGRST202", "PGRST204"].includes(e?.code);

export function createCartRouter({ index, db = supabaseAdmin, env = process.env, requireAuth = realRequireAuth, requiresActivePlan = realRequiresActivePlan, cloudflare, limits = LIMITS, now = () => new Date(), icons = null }) {
  const router = express.Router();
  const limit = (max, keyGenerator) => makeLimiter({ windowMs: 60_000, max, message: tooMany, ...(keyGenerator ? { keyGenerator } : {}) });
  const cf = cloudflare !== undefined ? cloudflare : cloudflareAddresses(env);
  const planGate = () => ({ requiresActivePlan: autoApplyRequiresPlan(env) ? requiresActivePlan : async () => ({ ok: true }) });

  router.use((_req, res, next) => {
    res.set({ "X-Robots-Tag": "noindex", "Cache-Control": "private, no-store" });
    if (!cartEnabled(env) || !index) return fail(res, 404, "not_enabled", "The cart is not available yet.");
    next();
  });
  router.use(limit(limits.all, ipKey), requireAuth, companyNames, withIcons(icons));

  /** Rows of the live file for these keys (null = closed). Tried once more when the file changes at this very moment. */
  const ask = async (keys) => {
    const call = (lane) => {
      const live = index.current();
      if (!live) throw Object.assign(new Error("loading"), { code: "loading" });
      return live.reader.call("jobs", { keys }, lane);
    };
    try { return await call(0); } catch (e) { if (e?.code !== "unavailable") throw e; return call(1); }
  };
  const handle = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e?.code === "loading") return fail(res.set("Retry-After", "15"), 503, "loading", "Loading jobs, a moment.");
      if (["busy", "unavailable", "timeout"].includes(e?.code)) return fail(res.set("Retry-After", "5"), 503, "busy", "Busy. Try again in a moment.");
      if ((e?.status >= 400 && e.status < 500) || e?.code === "applier_not_ready") return fail(res, e.status, e.code, e.message, e.extra);
      if (notApplied(e)) return fail(res, 503, "not_ready", "The cart is not available yet.");
      console.error("[cart]", String((e && e.message) || e).slice(0, 300));
      fail(res, 500, "failed", "That did not work. Try again.");
    }
  };
  const view = (items) => ({ items, count: items.length, ready: items.filter((i) => i.ready).length, max: CART_MAX });
  const bad = (res, message) => fail(res, 400, "invalid_input", message);

  router.get("/", limit(limits.read), handle(async (req, res) => {
    res.json(view((await readCart({ db, ask, userId: req.user.id, now: now() })).items));
  }));

  router.post("/items", limit(limits.write), handle(async (req, res) => {
    const keys = req.body?.keys;
    if (!Array.isArray(keys) || !keys.length || keys.length > CART_MAX || !keys.every((k) => typeof k === "string" && KEY_RE.test(k))) return bad(res, `keys must be 1 to ${CART_MAX} job keys.`);
    res.json({ ...(await addToCart({ db, ask, userId: req.user.id, keys: [...new Set(keys)], now: now() })), max: CART_MAX });
  }));

  router.post("/items/:key", limit(limits.write), handle(async (req, res) => {
    if (!KEY_RE.test(req.params.key)) return fail(res, 404, "not_found", "There is no such job.");
    const { added, skipped, count } = await addToCart({ db, ask, userId: req.user.id, keys: [req.params.key], now: now() });
    if (skipped[0]) return fail(res, 409, skipped[0].code, skipped[0].message);
    res.json({ item: added[0], count, max: CART_MAX });
  }));

  router.delete("/items/:key", limit(limits.write), handle(async (req, res) => {
    if (!KEY_RE.test(req.params.key)) return fail(res, 404, "not_found", "There is no such job.");
    const { error } = await db.from("apply_cart").delete().eq("user_id", req.user.id).eq("key", req.params.key);
    if (error) throw error;
    res.json({ key: req.params.key, removed: true });
  }));

  router.delete("/", limit(limits.write), handle(async (req, res) => {
    const { error } = await db.from("apply_cart").delete().eq("user_id", req.user.id);
    if (error) throw error;
    res.json(view([]));
  }));

  router.get("/quote", limit(limits.read), handle(async (req, res) => {
    res.json(await quoteCart({ db, ask, env, planGate: planGate(), cf, userId: req.user.id, loginEmail: req.user.email || null, now: now() }));
  }));

  router.post("/start", limit(limits.start), handle(async (req, res) => {
    const { request_id: requestId, jobs = null } = req.body || {};
    if (typeof requestId !== "string" || !REQUEST_RE.test(requestId)) return bad(res, "Send the request_id of the quote.");
    if (jobs !== null && !(Number.isInteger(jobs) && jobs > 0)) return bad(res, "jobs must be the number of jobs in the quote.");
    const out = await startCart({ db, ask, planGate: planGate(), userId: req.user.id, requestId, jobs, now: now() });
    res.status(out.already ? 200 : 201).json(out);
  }));

  router.get("/batches/:id", limit(limits.read), handle(async (req, res) => {
    const out = UUID_RE.test(req.params.id) ? await cartBatchJobs({ db, userId: req.user.id, batchId: req.params.id }) : null;
    if (!out) return fail(res, 404, "not_found", "Run not found.");
    res.json(out);
  }));

  return router;
}
