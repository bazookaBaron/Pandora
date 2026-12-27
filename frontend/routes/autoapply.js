/**
 * Vloombox AutoApply HTTP API. Contract: docs/autoapply-contract.md.
 *
 *   createAutoApplyRouter(deps)  -> Express router with every /api/autoapply/* route
 *   createInboundHandler(deps)   -> POST /api/inbound/email handler (HMAC, no auth;
 *                                   mount behind express.raw so req.body is a Buffer)
 *   runAutoApplyRefunds(deps)    -> one refunds-cron pass
 *
 * Every dependency is injectable (db = Supabase service-role client, razorpay,
 * resend, getUserPlan, authenticate, limiters) so tests never touch the network.
 * Errors are always { error: { code, message } }.
 */
import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import { rateLimit } from "express-rate-limit";

import { AUTO_APPLY, applicationPricePaise } from "../config/tiers.js";
import { supabaseAdmin } from "../lib/supabaseAdmin.js";
import { verifyToken } from "../lib/requireAuth.js";
import { getUserPlan as realGetUserPlan, requiresActivePlan as realRequiresActivePlan } from "../lib/entitlements.js";
import * as realRazorpay from "../services/razorpay.js";
import * as realResend from "../services/resend.js";

import { publicQuestions, metaOf, validateAnswer, isValidKey, isRequiredKey, missingRequired, learnedKey, LEARNED_KEY_RE, QUESTION_BY_KEY } from "../lib/autoapply/questions.js";
import { CHOICE_KINDS } from "../lib/autoapply/answerTypes.js";
import { validatePrefsInput, sanitizeProfileDraft, cleanText, MIN_SCORE_DEFAULT, parseNumber, fmtNum } from "../lib/autoapply/setupOptions.js";
import { decryptSecret } from "../lib/autoapply/vault.js";
import { createAutoApplyAnswersRouter } from "./autoapplyAnswers.js";
import { engineState, liveCounts, liveStatus } from "../lib/autoapply/liveStatus.js";
import { batchState, restartBatch } from "../lib/autoapply/batchStates.js";
import { autoApplyRequiresPlan, isEligiblePlan, usageFor } from "../lib/autoapply/limits.js";
import { AAError, createAutoApplyOrder, quoteAutoApplyCoupon, verifyAutoApplyPayment, handleAutoApplyWebhook, expirePendingOrders } from "../lib/autoapply/orders.js";
import { assertActivePlan, createTopupOrder, handleWalletWebhook, notifyWaitingFunds, remindWaitingFunds, retriggerFor, startBatch, verifyTopup, walletSummary } from "../lib/autoapply/wallet.js";
import { verifyInbound, storeInbound, settleMail, settlePendingMail } from "../lib/autoapply/inbound.js";
import { cloudflareAddresses, forwardState, forwardTarget, refreshForward, requestForward } from "../lib/autoapply/emailForward.js";
import { INSTANT_KINDS, mailReader } from "../lib/autoapply/mailAi.js";
import { mailDb as realMailDb } from "../lib/autoapply/mailDb.js";
import { sendPushForMail, sendPushToUser, vapidConfig, isAllowedPushEndpoint } from "../lib/autoapply/push.js";
import { cleanupExpiredMail, sendDailyAlerts, sendInstantEmail } from "../lib/autoapply/mailJobs.js";
import { NOTIFY_CATEGORIES } from "../lib/autoapply/classify.js";
import { processRefunds } from "../lib/autoapply/refunds.js";
import { profileCheck, profileReadiness } from "../lib/autoapply/profileGate.js";
import { normMustCompanies } from "../lib/autoapply/companies.js";
import { applyCountryOf, jobCodes, market as countryMarket, COUNTRY_WIDE, GENERIC_ANYWHERE } from "../lib/autoapply/applyCountry.js";
import { BROADEN_MAX, broadenPlan, evaluate as supplyEvaluate, titleKeywords, userCtx as supplyUserCtx, widenedLabel } from "../lib/autoapply/supplyMatch.js";
import { batchCounts, matchConfirmationMails, replyStats, STATS_WINDOW_DAYS } from "../lib/autoapply/insights.js";
import { healthSummary, isAdminUser } from "../lib/autoapply/health.js";
import { sendInterviewReminders } from "../lib/autoapply/reminders.js";
import { extractText, draftFromText, maybeEnrichWithAi, upgradeLegacyProfile } from "../lib/autoapply/resumeParse.js";
import { searchColleges } from "../lib/autoapply/colleges.js";
import { searchCities } from "../lib/autoapply/cities.js";
import { CURRENT_TITLE_OPTIONS } from "../lib/autoapply/setupOptions.js";
const SUGGEST_TITLES = CURRENT_TITLE_OPTIONS.map((o) => o.value);
import { isVerifyItem, confirmSubmitted, notSubmitted } from "../lib/autoapply/verify.js";
import { autoResolveVerify } from "../lib/autoapply/verifyAuto.js";
import { readyItems, buildForm, publicForm, parseSubmission, applySubmission, notifyReadyNeedsYou, expireFinalBatchNeedsYou, metaFromItem, purgeOnceAnswers, closeWaitingTasks } from "../lib/autoapply/needsYouForm.js";

export { AAError, handleAutoApplyWebhook, handleWalletWebhook };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
/**
 * Per-batch status histogram {batchId: {status: n}} via one GROUP BY (sql/53 aa_task_status_counts).
 * Falls back to counting a capped row scan when the RPC is not deployed yet.
 */
async function statusCountsFor(db, userId, batchIds) {
  const out = new Map(batchIds.map((id) => [id, {}]));
  if (!batchIds.length) return out;
  const { data, error } = await db.rpc("aa_task_status_counts", { p_user: userId, p_batch_ids: batchIds });
  if (!error && Array.isArray(data)) {
    for (const r of data) {
      const c = out.get(r.batch_id);
      if (c) c[r.status] = Number(r.n) || 0;
    }
    return out;
  }
  console.warn("[autoapply] status-count rpc unavailable, falling back to row scan:", (error && error.message) || error);
  const { data: rows, error: tErr } = await db.from("aa_tasks").select("batch_id, status").eq("user_id", userId).in("batch_id", batchIds).limit(10000);
  if (tErr) throw tErr;
  for (const t of rows || []) {
    const c = out.get(t.batch_id);
    if (c) c[t.status] = (c[t.status] || 0) + 1;
  }
  return out;
}

const TASK_FIELDS = "id, company, title, ats, status, reason_code, score, submitted_at, updated_at, apply_url, confirmation_text, proof_path, not_charged, lease_until";

const APPLYING_STATUSES = ["claimed", "running", "waiting_code", "submitting"];
/**
 * Live (lease-aware) counts per batch from the GROUP BY histogram: an application in an active status only counts as
 * 'applying' while its lease is alive. The few in-flight rows (bounded by worker concurrency) are fetched separately, so
 * this stays correct when task rows are paginated or omitted (?summary=1).
 */
async function liveCountsFor(db, userId, batchIds, histograms, at = new Date()) {
  const out = new Map(batchIds.map((id) => [id, { ...(histograms.get(id) || {}) }]));
  if (!batchIds.length) return out;
  const { data, error } = await db
    .from("aa_tasks")
    .select("batch_id, status, lease_until")
    .eq("user_id", userId)
    .in("batch_id", batchIds)
    .in("status", APPLYING_STATUSES)
    .limit(5000);
  if (error) throw error;
  for (const c of out.values()) for (const st of APPLYING_STATUSES) delete c[st];
  for (const t of data || []) {
    const c = out.get(t.batch_id);
    if (c) { const k = liveCounts([t], at); for (const [kk, n] of Object.entries(k)) c[kk] = (c[kk] || 0) + n; }
  }
  return out;
}
const PROOF_BUCKET = "aa-proof";
const PROOF_URL_TTL_S = 300; // signed proof URLs live 5 minutes
const EDITABLE_BATCH = ["paid", "shortlisting", "review", "running", "paused", "waiting_supply", "waiting_profile", "waiting_funds"];
const CONFIRM_MAIL_FIELDS = "id, subject, sender, from_name, company, received_at, category";

/** Task row for the client: proof_path is replaced by has_proof (the path itself is only used server-side). */
function publicTask(t) {
  const { proof_path, lease_until: _lease, ...rest } = t;
  return { ...rest, has_proof: !!proof_path };
}
const MAX_JSON_BYTES = 100 * 1024;
const RESUME_MAX_BYTES = 5 * 1024 * 1024;
const RESUME_TYPES = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

const mailDomain = () => process.env.AA_MAIL_DOMAIN || "apply.vloombox.in";

function sendError(res, err, where) {
  if (err instanceof AAError || (err && Number.isInteger(err.status) && typeof err.code === "string" && /^[a-z_]+$/.test(err.code))) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}), ...(err.extra ? err.extra : {}) } });
  }
  console.error(`[autoapply] ${where}:`, (err && (err.message || err.details)) || String(err));
  return res.status(500).json({ error: { code: "internal", message: "Something went wrong." } });
}

const wrap = (where, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!res.headersSent) sendError(res, err, where);
  }
};

const bad = (message, code = "invalid_input") => new AAError(400, code, message);
/** 400 with per-field messages: { error: { code: 'invalid_input', message, fields: {key: message} } }. */
const badFields = (fields) => {
  const e = bad(Object.values(fields)[0] || "Check the highlighted fields.");
  e.fields = fields;
  return e;
};
const notFound = (what = "Not found.") => new AAError(404, "not_found", what);

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function jsonSizeOk(v) {
  try {
    return Buffer.byteLength(JSON.stringify(v), "utf8") <= MAX_JSON_BYTES;
  } catch {
    return false;
  }
}

/** Default auth: same verification as lib/requireAuth.js, contract error shape. An outage is a 503 with requireAuth's
 *  own body: the token may be fine, so the browser must not end the session. */
export async function defaultAuthenticate(req, res, next, verify = verifyToken) {
  const h = String(req.headers.authorization || "").trim();
  const m = /^Bearer\s+(.+)$/i.exec(h);
  const { user, unavailable } = m ? await verify(m[1].trim()) : { user: null, unavailable: false };
  if (unavailable) return res.status(503).json({ error: "auth_unavailable", message: "We could not check your sign-in. Please try again in a moment." });
  if (!user) return res.status(401).json({ error: { code: "auth_required", message: "Sign in required." } });
  req.user = user;
  req.authToken = m[1].trim();
  next();
}

const passThrough = (_req, _res, next) => next();

/**
 * Seconds since the user last actually authenticated: the newest `amr[].timestamp` of the Supabase access token
 * (the token itself was verified by authenticate). Not `iat`: a session refresh re-issues the token with a fresh
 * iat but keeps amr, so only a real sign-in / reauthentication resets this. null when amr is missing / unusable.
 */
export function authAgeS(token, nowMs = Date.now()) {
  const part = String(token || "").split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    const stamps = (Array.isArray(claims && claims.amr) ? claims.amr : [])
      .map((a) => Number(a && a.timestamp))
      .filter((t) => Number.isFinite(t) && t > 0);
    if (!stamps.length) return null;
    return Math.floor(nowMs / 1000) - Math.max(...stamps);
  } catch {
    return null;
  }
}
export const REAUTH_MAX_AGE_S = 10 * 60;

/** Tiny per-process TTL cache (bounded; oldest entry evicted first). */
function ttlCache(ttlMs, max = 500) {
  const m = new Map();
  return {
    get(k, nowMs) {
      const e = m.get(k);
      if (!e) return undefined;
      if (e.exp <= nowMs) {
        m.delete(k);
        return undefined;
      }
      return e.v;
    },
    set(k, v, nowMs) {
      if (m.size >= max) m.delete(m.keys().next().value);
      m.set(k, { v, exp: nowMs + ttlMs });
    },
  };
}
const SUPPLY_TTL_MS = 10 * 60 * 1000;
const SUPPLY_MAX_ROWS = 5000;
const STATS_TTL_MS = 5 * 60 * 1000;
const STATS_MAX_ROWS = 5000;

// ── alias ─────────────────────────────────────────────────────────────────────
export function slugFirstName(s) {
  const slug = String(s || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 20);
  return slug || "user";
}

export function randomTag(n = 4) {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.randomBytes(n);
  let out = "";
  for (let i = 0; i < n; i++) out += abc[bytes[i] % abc.length];
  return out;
}

function firstNameFor({ bodyProfile, existing, email }) {
  const p = bodyProfile || (existing && existing.profile) || {};
  if (p.first_name) return p.first_name;
  if (p.name) return String(p.name).trim().split(/\s+/)[0];
  return String(email || "").split("@")[0].split(/[._+-]/)[0];
}

export function normAlertPrefs(v) {
  const o = v && typeof v === "object" ? v : {};
  return { email: o.email !== false, push: o.push !== false };
}

const INBOX_TABS = { important: "important", codes: "code" };
const INBOX_LIST_FIELDS = "id, sender, from_name, company, subject, codes, is_human, received_at, text_excerpt, category, kind, has_attachments, read_at, expires_at";
const INBOX_DETAIL_FIELDS = `${INBOX_LIST_FIELDS}, links`;
// Test / Offer fields (sql/mail/08). Until that column exists the inbox reads without it.
const withDetails = (fields) => `${fields}, details`;
const missingDetails = (err) => !!err && /\bdetails\b/i.test(String(err.message || ""));
const INBOX_CATEGORIES = ["code", "received", "rejected", "important", "other"];
const INBOX_KINDS = ["interview", "assessment", "offer", "action", "recruiter", "rejection"];
const INTERVIEW_FIELDS = "id, mail_event_id, company, role, starts_at, ends_at, timezone, tz_assumed, time_text, duration_min, meeting_url, meeting_provider, schedule_url, location, mode, round, interview_type, source, created_at";

/** PostgREST-safe ilike term: drop the characters that are syntax in .or() filters. */
const searchTerm = (q) => String(q || "").replace(/[%_,()*\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
/** ilike body for an exact company name picked from the filter list ("Acme, Inc.", "Tata (TCS)"). It is a plain
 *  .ilike() filter (not inside .or()), so commas / parentheses are safe; wildcard and escape characters become '_'
 *  (any one character) instead of a space, so the name still matches itself. */
export const companyTerm = (q) => String(q || "").replace(/[%_*\\]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120);

// ── prefs normalisation ─────────────────────────────────────────────────────
// titles / locations / min_score come from the setup dropdowns (lib/autoapply/setupOptions.js, same rules as the
// client); blocked companies and the current employer are short free text.
const COMPANY_MAX = 80;
function cleanCompany(v, field, errors) {
  const t = cleanText(v);
  if (/[<>]/.test(t)) errors[field] = "Remove < and > characters.";
  else if (t && !/[\p{L}\p{N}]/u.test(t)) errors[field] = "Enter a real company name.";
  else if (t.length > COMPANY_MAX) errors[field] = `At most ${COMPANY_MAX} characters per company.`;
  return t;
}
function normPrefs(prefs, saved) {
  if (!isPlainObject(prefs)) throw bad("prefs must be an object.");
  // No user knobs for match strictness or company lists: the matcher always uses its default (open-ended).
  const { min_score: _ms, match_level: _ml, blocked_companies: _bc, ...input } = prefs;
  const { prefs: out, errors } = validatePrefsInput({ ...input, min_score: MIN_SCORE_DEFAULT }, { saved: isPlainObject(saved) ? saved : undefined });
  out.min_score = MIN_SCORE_DEFAULT;
  out.blocked_companies = [];
  if (out.blocked_companies !== undefined) {
    if (!Array.isArray(out.blocked_companies) || out.blocked_companies.some((x) => typeof x !== "string")) errors.blocked_companies = "Must be a list of company names.";
    else {
      const list = [...new Set(out.blocked_companies.map((c) => cleanCompany(c, "blocked_companies", errors)).filter(Boolean))];
      if (list.length > 50) errors.blocked_companies = "At most 50 blocked companies.";
      out.blocked_companies = list;
    }
  }
  if (out.current_employer !== undefined) {
    if (typeof out.current_employer !== "string") errors.current_employer = "Must be text.";
    else out.current_employer = cleanCompany(out.current_employer, "current_employer", errors);
  }
  if (Object.keys(errors).length) throw badFields(Object.fromEntries(Object.entries(errors).map(([k, v]) => [`prefs.${k}`, v])));
  return out;
}

// ── supply matching ─────────────────────────────────────────────────────────
// prefs.apply_country (US / IN / EU): only jobs of that market match, remote included. A country-wide location
// ('Pan India', 'Anywhere in US', 'Europe') only matches jobs of its own country; 'Anywhere' matches every job.
// Same rules as cloud_hunter/saas/matching.py location_ok.
export function matchesPrefs(job, prefs) {
  const t = String(job.title || "").toLowerCase();
  const loc = String(job.location || "").toLowerCase();
  const company = String(job.company || "").toLowerCase();
  const titles = (prefs && prefs.titles) || [];
  const locations = (prefs && prefs.locations) || [];
  const blocked = (prefs && prefs.blocked_companies) || [];
  const jc = countryMarket(job.country);
  const ac = prefs && prefs.apply_country ? countryMarket(prefs.apply_country) : null;
  if (ac && jc !== ac) return false;
  if (blocked.some((b) => b && company.includes(String(b).toLowerCase()))) return false;
  if (titles.length) {
    const ok = titles.some((want) => {
      const w = String(want).toLowerCase().trim();
      if (!w) return false;
      if (t.includes(w)) return true;
      const toks = w.split(/\s+/).filter((x) => x.length > 1);
      return toks.length > 0 && toks.every((tok) => t.includes(tok));
    });
    if (!ok) return false;
  }
  if (locations.length) {
    const ok = locations.some((want) => {
      const w = String(want).toLowerCase().trim().replace(/\s+/g, " ");
      if (GENERIC_ANYWHERE.has(w)) return true;
      const wide = COUNTRY_WIDE[w];
      if (wide) return jc === wide || (jc === null && ac === null);
      return w && (loc.includes(w) || (w === "remote" && /remote|anywhere/.test(loc)));
    });
    if (!ok) return false;
  }
  return true;
}

// ── router ──────────────────────────────────────────────────────────────────
export function createAutoApplyRouter(deps = {}) {
  const db = deps.db || supabaseAdmin;
  const mailDb = deps.mailDb || (deps.db ? deps.db : realMailDb);
  const getEnv = deps.env || process.env;
  const razorpay = deps.razorpay || realRazorpay;
  const getUserPlan = deps.getUserPlan || realGetUserPlan;
  // plan gate for wallet batches: entitlements.requiresActivePlan (effective plan). A test that injects only
  // getUserPlan gets the same decision derived from it.
  const requiresActivePlan = deps.requiresActivePlan || (deps.getUserPlan ? null : realRequiresActivePlan);
  // AUTO_APPLY_REQUIRES_PLAN (default on): off = every account can start, resume and restart wallet batches. All
  // other limits (monthly, daily, per company, consent, profile, balance) stay.
  const planGate = () => (autoApplyRequiresPlan(getEnv) ? { requiresActivePlan, getUserPlan } : { requiresActivePlan: async () => ({ ok: true }) });
  const authenticate = deps.authenticate || defaultAuthenticate;
  const limiters = deps.limiters || {};
  const writeLimiter = limiters.write || passThrough;
  const checkoutLimiter = limiters.checkout || passThrough;
  const revealLimiter =
    limiters.reveal ||
    rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => `aa-reveal:${req.user && req.user.id}`,
      validate: false,
      handler: (_req, res) =>
        res.status(429).json({ error: { code: "rate_limited", message: "Too many password reveals; try again in an hour." } }),
    });
  const restartLimiter =
    limiters.restart ||
    rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => `aa-restart:${req.user && req.user.id}`,
      validate: false,
      handler: (_req, res) =>
        res.status(429).json({ error: { code: "rate_limited", message: "Too many restarts; try again in an hour." } }),
    });
  // each request can make Cloudflare mail someone, so few per user
  const forwardLimiter =
    limiters.forward ||
    rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: 6,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => `aa-forward:${req.user && req.user.id}`,
      validate: false,
      handler: (_req, res) =>
        res.status(429).json({ error: { code: "rate_limited", message: "Too many tries; try again in an hour." } }),
    });
  const cf = deps.cloudflare !== undefined ? deps.cloudflare : cloudflareAddresses(getEnv);
  const now = deps.now || (() => new Date());
  const vaultKey = deps.vaultKey; // undefined -> AA_VAULT_KEY
  // Pack buying is retired (wallet, sql/55). Only tests of the old purchase / verify code pass legacyPacks: true.
  const legacyPacks = deps.legacyPacks === true;
  const packsRetired = () => new AAError(410, "packs_retired", "Packs are no longer sold. Add money to your wallet and start applying.");

  const router = express.Router();

  // GET /public: what the signed-out pricing page needs (no user data, so before authenticate)
  router.get("/public", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
      requires_plan: autoApplyRequiresPlan(getEnv),
      // live for everyone (not only for the ALL_ROLES_EMAILS test list)
      all_roles: /^(1|true|yes|on)$/i.test(String(getEnv.ALL_ROLES_ENABLED || "").trim()) && !String(getEnv.ALL_ROLES_EMAILS || "").trim(),
      price_paise: applicationPricePaise(),
    });
  });

  router.use(authenticate);
  const supplyCache = ttlCache(SUPPLY_TTL_MS);
  const statsCache = ttlCache(STATS_TTL_MS);
  const reauthMaxAgeS = deps.reauthMaxAgeS ?? REAUTH_MAX_AGE_S;

  const getProfile = async (userId) => {
    const { data, error } = await db.from("aa_profiles").select("*").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return data || null;
  };

  // public.profiles.country (IP-derived, server-written): the apply country's last fallback. Never fails a request.
  const getProfileCountry = async (userId) => {
    try {
      const { data, error } = await db.from("profiles").select("country").eq("id", userId).maybeSingle();
      return error || !data ? null : data.country || null;
    } catch {
      return null;
    }
  };

  // learned answers (q.<sha1>) with the kind / options / label they were asked as (aa_answers.meta, sql/59)
  const getLearned = async (userId) => {
    let r = await db.from("aa_answers").select("question_key, answer, meta, updated_at").eq("user_id", userId);
    if (r.error) r = await db.from("aa_answers").select("question_key, answer, updated_at").eq("user_id", userId);   // sql/59 not applied yet
    if (r.error) throw r.error;
    return (r.data || []).filter((x) => LEARNED_KEY_RE.test(String(x.question_key)));
  };
  const getAnswers = async (userId) => {
    const { data, error } = await db.from("aa_answers").select("question_key, answer").eq("user_id", userId);
    if (error) throw error;
    return Object.fromEntries((data || []).map((r) => [r.question_key, r.answer]));
  };

  const ownBatch = async (userId, id) => {
    if (!UUID_RE.test(String(id))) throw notFound("Run not found.");
    const { data, error } = await db.from("aa_batches").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Run not found.");
    return data;
  };

  const updateBatchIf = async (batch, allowed, patch) => {
    if (!allowed.includes(batch.status)) {
      throw new AAError(409, "invalid_state", `This run is '${batch.status}'; this action needs one of: ${allowed.join(", ")}.`);
    }
    const { data, error } = await db.from("aa_batches").update(patch).eq("id", batch.id).eq("status", batch.status).select("*");
    if (error) throw error;
    if (!data || !data[0]) throw new AAError(409, "invalid_state", "This run changed meanwhile; reload and retry.");
    return data[0];
  };

  // Close the user's open needs-you item of kind 'profile' once no batch waits on the profile any more
  // (the scheduler does the same on its passes; cancel / pause move the batch out of 'waiting_profile' here).
  const closeProfileItemIfIdle = async (userId, resolution = "dismissed") => {
    const { count, error } = await db
      .from("aa_batches")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "waiting_profile");
    if (error) throw error;
    if (count) return;
    const { error: uErr } = await db
      .from("aa_needs_you")
      .update({ resolved_at: now().toISOString(), resolution })
      .eq("user_id", userId)
      .eq("kind", "profile")
      .is("resolved_at", null);
    if (uErr) throw uErr;
  };

  // GET /me
  router.get(
    "/me",
    wrap("me", async (req, res) => {
      const uid = req.user.id;
      const [plan, prof, usage, answers, profileCountry] = await Promise.all([getUserPlan(uid), getProfile(uid), usageFor(db, uid, now()), getAnswers(uid), getProfileCountry(uid)]);
      const alias = prof && prof.apply_alias;
      res.json({
        eligible: !autoApplyRequiresPlan(getEnv) || isEligiblePlan(plan),
        requires_plan: autoApplyRequiresPlan(getEnv),
        plan,
        onboarding_done: !!(prof && prof.onboarding_done),
        profile: upgradeLegacyProfile((prof && prof.profile) || {}, SUGGEST_TITLES),
        prefs: (prof && prof.prefs) || {},
        // US / IN / EU: Auto Apply only applies to jobs of this country (lib/autoapply/applyCountry.js)
        apply_country: applyCountryOf((prof && prof.prefs) || {}, answers, profileCountry),
        profile_country: profileCountry,
        resume_path: (prof && prof.resume_path) || null,
        consent_at: (prof && prof.consent_at) || null,
        email: {
          mode: (prof && prof.email_mode) || "inbox",
          alias: alias || null,
          address: alias ? `${alias}@${mailDomain()}` : null,
          contact_email: (prof && prof.contact_email) || req.user.email || null,
          forward: forwardState(prof, { enabled: !!cf, loginEmail: req.user.email }),
        },
        alert_prefs: normAlertPrefs(prof && prof.alert_prefs),
        review_before_apply: false, // no approval step any more (sql/62): batches start applying once matched
        usage,
        // same rules as the scheduler's gate (saas/profile_gate.py): a paid batch waits in 'waiting_profile' until ok
        profile_check: profileCheck(prof, answers),
        // same items as a percentage, each missing item with the Setup link that fixes it
        readiness: profileReadiness(prof, answers),
        is_admin: isAdminUser(req.user, getEnv),
        config: AUTO_APPLY,
      });
    }),
  );

  // PUT /profile
  router.put(
    "/profile",
    writeLimiter,
    wrap("profile", async (req, res) => {
      const uid = req.user.id;
      const b = req.body || {};
      const existing = await getProfile(uid);
      const patch = {};
      if (b.profile !== undefined) {
        if (!isPlainObject(b.profile) || !jsonSizeOk(b.profile)) throw bad("profile must be an object (max 100 KB).");
        const { profile: cleanProfile, errors: pErr } = sanitizeProfileDraft(b.profile);
        if (Object.keys(pErr).length) throw badFields(Object.fromEntries(Object.entries(pErr).map(([k, v]) => [`profile.${k}`, v])));
        patch.profile = cleanProfile;
      }
      if (b.prefs !== undefined) {
        const p = normPrefs(b.prefs, existing && existing.prefs);
        // the apply country is always stored: the one sent, else the saved one, else derived (answer / profile)
        if (!p.apply_country) {
          const [answers, profileCountry] = await Promise.all([getAnswers(uid), getProfileCountry(uid)]);
          p.apply_country = applyCountryOf(existing && existing.prefs, answers, profileCountry);
        }
        if (!jsonSizeOk(p)) throw bad("prefs is too large.");
        patch.prefs = p;
      }
      if (b.email_mode !== undefined) {
        if (!["inbox", "gmail_forward"].includes(b.email_mode)) throw bad("email_mode must be 'inbox' or 'gmail_forward'.");
        patch.email_mode = b.email_mode;
      }
      if (b.alert_prefs !== undefined) {
        if (!isPlainObject(b.alert_prefs)) throw bad("alert_prefs must be an object.");
        const cur = normAlertPrefs(existing && existing.alert_prefs);
        for (const k of ["email", "push"]) {
          if (b.alert_prefs[k] !== undefined && typeof b.alert_prefs[k] !== "boolean") throw bad(`alert_prefs.${k} must be a boolean.`);
        }
        patch.alert_prefs = { email: b.alert_prefs.email ?? cur.email, push: b.alert_prefs.push ?? cur.push };
      }
      if (b.contact_email !== undefined) {
        // never empty: it is the email on every application form
        if (b.contact_email === null || b.contact_email === "") patch.contact_email = req.user.email || null;
        else if (typeof b.contact_email === "string" && EMAIL_RE.test(b.contact_email.trim()) && b.contact_email.length <= 320) {
          patch.contact_email = b.contact_email.trim();
          if (patch.contact_email.toLowerCase().endsWith(`@${mailDomain().toLowerCase()}`)) throw bad("Use your own email address.");
        } else throw bad("contact_email must be a valid email address.");
      }
      // no approval step any more (sql/62): an older client may still send the toggle; it is accepted and kept off
      if (b.review_before_apply !== undefined) {
        if (typeof b.review_before_apply !== "boolean") throw bad("review_before_apply must be a boolean.");
        patch.review_before_apply = false;
      }
      if (b.onboarding_done !== undefined) {
        if (typeof b.onboarding_done !== "boolean") throw bad("onboarding_done must be a boolean.");
        patch.onboarding_done = b.onboarding_done;
      }
      if (b.consent !== undefined) {
        if (b.consent !== true) throw bad("consent must be true when given.");
        if (!(existing && existing.consent_at)) patch.consent_at = now().toISOString();
      }
      if (patch.onboarding_done === true && !(existing && existing.consent_at) && !patch.consent_at) {
        throw new AAError(400, "consent_required", "Accept the AutoApply terms before finishing onboarding.");
      }
      if (!existing && patch.contact_email === undefined && req.user.email) patch.contact_email = req.user.email;

      const needAlias = !(existing && existing.apply_alias);
      const base = slugFirstName(firstNameFor({ bodyProfile: patch.profile, existing, email: req.user.email }));
      let row = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const write = { user_id: uid, ...patch };
        if (needAlias) write.apply_alias = `${base}.${randomTag(4)}`;
        const { data, error } = await db.from("aa_profiles").upsert(write, { onConflict: "user_id" }).select("*").single();
        if (!error) {
          row = data;
          break;
        }
        const dup = error.code === "23505" || /duplicate key/i.test(String(error.message || ""));
        if (!(dup && needAlias)) throw error;
      }
      if (!row) throw new AAError(500, "alias_failed", "Could not allocate an apply address; retry.");
      res.json({ ok: true, profile: row });
    }),
  );

  // Company mail to the user's own email (lib/autoapply/emailForward.js). GET asks Cloudflare whether a pending
  // address was verified; POST sends the link (again = a new link).
  const forwardErr = (e) => (e && e.forward ? new AAError(e.status, e.code, e.message) : e);
  router.get(
    "/email-forward",
    wrap("email-forward", async (req, res) => {
      let prof = await getProfile(req.user.id);
      try {
        prof = await refreshForward({ db, cf, prof, loginEmail: req.user.email, now });
      } catch (e) {
        console.warn("[autoapply/forward] status check failed:", (e && e.message) || String(e));
      }
      res.json({ forward: forwardState(prof, { enabled: !!cf, loginEmail: req.user.email }) });
    }),
  );
  router.post(
    "/email-forward",
    writeLimiter,
    forwardLimiter,
    wrap("email-forward", async (req, res) => {
      try {
        const prof = await requestForward({ db, cf, prof: await getProfile(req.user.id), loginEmail: req.user.email, mailDomain: mailDomain(), now });
        res.json({ forward: forwardState(prof, { enabled: true, loginEmail: req.user.email }) });
      } catch (e) {
        throw forwardErr(e);
      }
    }),
  );

  // POST /resume
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: RESUME_MAX_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = RESUME_TYPES[file.mimetype] || (/\.(pdf|docx)$/i.exec(file.originalname || "") || [])[1];
      if (ext) cb(null, true);
      else cb(new AAError(400, "invalid_file", "Upload a PDF or DOCX resume."));
    },
  });
  const uploadResume = (req, res, next) =>
    upload.single("resume")(req, res, (err) => {
      if (!err) return next();
      if (err instanceof AAError) return sendError(res, err);
      if (err.code === "LIMIT_FILE_SIZE") return sendError(res, new AAError(413, "file_too_large", "Resume must be 5 MB or smaller."));
      return sendError(res, new AAError(400, "invalid_file", err.message || "Invalid upload."));
    });

  router.post(
    "/resume",
    writeLimiter,
    uploadResume,
    wrap("resume", async (req, res) => {
      const uid = req.user.id;
      const file = req.file;
      if (!file || !file.buffer || !file.buffer.length) throw new AAError(400, "invalid_file", "Attach the resume as form field 'resume'.");
      const ext = RESUME_TYPES[file.mimetype] || (/\.(pdf|docx)$/i.exec(file.originalname || "") || [])[1].toLowerCase();
      // a PDF may carry junk bytes (BOM, whitespace) before %PDF; readers accept it anywhere in the first 1 KB
      const head = file.buffer.subarray(0, 1024).toString("latin1");
      if ((ext === "pdf" && !head.includes("%PDF-")) || (ext === "docx" && head.slice(0, 2) !== "PK")) {
        throw new AAError(400, "invalid_file", "The file is not a valid PDF or DOCX.");
      }
      const contentType = ext === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const resumePath = `${uid}/resume.${ext}`;
      const bucket = db.storage.from("aa-resumes");
      const { error: upErr } = await bucket.upload(resumePath, file.buffer, { contentType, upsert: true });
      if (upErr) throw upErr;
      const other = `${uid}/resume.${ext === "pdf" ? "docx" : "pdf"}`;
      Promise.resolve()
        .then(() => bucket.remove([other]))
        .catch(() => {});

      let parsed = {};
      try {
        const text = await (deps.extractText || extractText)(file.buffer, ext);
        parsed = draftFromText(text, now(), { titles: SUGGEST_TITLES });
        parsed = await maybeEnrichWithAi(parsed, text);
      } catch (e) {
        console.warn("[autoapply/resume] parse failed:", (e && e.message) || String(e));
        parsed = { source: "none" };
      }

      const { data: profile, error } = await db
        .from("aa_profiles")
        .upsert({ user_id: uid, resume_path: resumePath }, { onConflict: "user_id" })
        .select("*")
        .single();
      if (error) throw error;
      res.json({ resume_path: resumePath, parsed, profile });
    }),
  );

  // GET /colleges?q= : search the India colleges list (lib/autoapply/data/colleges.json, too big for the page bundle)
  router.get(
    "/colleges",
    wrap("colleges", async (req, res) => {
      const q = String(req.query.q || "").slice(0, 80);
      res.set("Cache-Control", "private, max-age=3600");
      res.json({ colleges: await searchColleges(q, 60) });
    }),
  );

  router.get(
    "/cities",
    wrap("cities", async (req, res) => {
      const q = String(req.query.q || "").slice(0, 60);
      const state = String(req.query.state || "").slice(0, 60);
      res.set("Cache-Control", "private, max-age=3600");
      res.json({ cities: await searchCities(q, state, 60) });
    }),
  );

  // GET/PUT /answers
  router.get(
    "/answers",
    wrap("answers", async (req, res) => {
      res.json({ questions: publicQuestions(), answers: await getAnswers(req.user.id) });
    }),
  );

  router.put(
    "/answers",
    writeLimiter,
    wrap("answers/put", async (req, res) => {
      const uid = req.user.id;
      const answers = req.body && req.body.answers;
      if (!isPlainObject(answers)) throw bad("answers must be an object of {key: value}.");
      const keys = Object.keys(answers);
      if (keys.length > 200) throw bad("Too many answers in one request.");
      const upserts = [];
      const deletes = [];
      const errors = {};
      const merged = { ...(await getAnswers(uid)) };
      const learned = keys.some((k) => LEARNED_KEY_RE.test(k)) ? await getLearned(uid) : [];
      const metaByKey = new Map(learned.map((r) => [r.question_key, r.meta]));
      // an invalid answer to an OPTIONAL standard question never blocks the save: it is stored empty and named in
      // `cleared` (the page shows a note); required ones still come back as field errors
      const cleared = {};
      const requested = { ...merged };
      for (const k of keys) if (QUESTION_BY_KEY.has(k)) { const r = validateAnswer(k, answers[k]); if (r.ok) requested[k] = r.value || ""; }
      for (const k of keys) {
        const v = validateAnswer(k, answers[k], metaByKey.get(k) || null);
        if (!v.ok && QUESTION_BY_KEY.has(k) && !isRequiredKey(k, requested)) {
          cleared[k] = v.message;
          if (merged[k] !== undefined) { delete merged[k]; deletes.push(k); }
          continue;
        }
        if (!v.ok) { errors[k] = v.message; continue; }
        if (v.value === null) { delete merged[k]; deletes.push(k); }
        else { merged[k] = v.value; upserts.push({ user_id: uid, question_key: k, answer: v.value, source: "user", updated_at: now().toISOString() }); }
      }
      // a standard answer cannot be cleared while it is still required
      for (const k of deletes) if (!errors[k] && isRequiredKey(k, merged)) errors[k] = "This answer is required.";
      // and a save cannot leave a required answer of the groups it touches blank (setup saves one group per
      // Continue; `part: true` = the page shows only some questions of a group), nor one that a saved answer switches on (Currently employed = Yes -> employer and title)
      const stdKeys = keys.filter((k) => QUESTION_BY_KEY.has(k));
      for (const [k, msg] of Object.entries(missingRequired(stdKeys, merged, { whole: req.body.part !== true }))) if (!errors[k]) errors[k] = msg === "Required." ? "This answer is required." : msg;
      // relevant experience cannot exceed total, checked on the saved result (either one may be in this request)
      const REL = "facts.relevant_experience_years", TOT = "facts.total_experience_years";
      if ((keys.includes(REL) || keys.includes(TOT)) && !errors[REL] && !errors[TOT]) {
        const rel = parseNumber(merged[REL], "years");
        const tot = parseNumber(merged[TOT], "years");
        if (rel !== null && tot !== null && tot >= 0 && rel > tot) errors[REL] = `Can't exceed total experience (${fmtNum(tot, 1)}).`;
      }
      if (Object.keys(errors).length) throw badFields(errors);
      if (upserts.length) {
        const { error } = await db.from("aa_answers").upsert(upserts, { onConflict: "user_id,question_key" });
        if (error) throw error;
      }
      if (deletes.length) {
        const { error } = await db.from("aa_answers").delete().eq("user_id", uid).in("question_key", deletes);
        if (error) throw error;
      }
      // one employer: fields.current_company is the answer; an older prefs.current_employer (the Role step used to
      // ask it) follows it, so the matcher never skips a stale employer
      if (keys.includes("fields.current_company")) {
        const prof = await getProfile(uid);
        const prefs = prof && isPlainObject(prof.prefs) ? prof.prefs : null;
        const emp = merged["fields.current_company"] || "";
        if (prefs && prefs.current_employer !== undefined && prefs.current_employer !== emp) {
          const { error } = await db.from("aa_profiles").update({ prefs: { ...prefs, current_employer: emp } }).eq("user_id", uid);
          if (error) throw error;
        }
      }
      res.json({ questions: publicQuestions(), answers: await getAnswers(uid), ...(Object.keys(cleared).length ? { cleared } : {}) });
    }),
  );

  // Saved answers: the learned answers (from needs-you) the worker reuses. List / edit / delete.
  router.get(
    "/answers/learned",
    wrap("answers/learned", async (req, res) => {
      const rows = await getLearned(req.user.id);
      const answers = rows
        .filter((r) => !(r.meta && r.meta.once === true))
        .map((r) => {
          const m = metaOf(r.meta) || {};
          const options = m.options || [];
          // a question answered by picking takes only its listed options; without a list it can only be deleted
          return { key: r.question_key, answer: r.answer, label: m.label || null, kind: m.kind || "text", options, min: m.min ?? null, max: m.max ?? null, locked: CHOICE_KINDS.includes(m.kind) && !options.length, updated_at: r.updated_at || null };
        })
        .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
      res.set("Cache-Control", "no-store");
      res.json({ answers });
    }),
  );

  router.put(
    "/answers/learned/:key",
    writeLimiter,
    wrap("answers/learned/put", async (req, res) => {
      const uid = req.user.id;
      const key = String(req.params.key || "");
      if (!LEARNED_KEY_RE.test(key)) throw notFound("Answer not found.");
      const row = (await getLearned(uid)).find((r) => r.question_key === key);
      if (!row) throw notFound("Answer not found.");
      const m = metaOf(row.meta);
      if (m && CHOICE_KINDS.includes(m.kind) && !(m.options || []).length) throw bad("We don't have this question's options, so it can't be changed. You can delete it.");
      const v = validateAnswer(key, req.body && req.body.answer, m && CHOICE_KINDS.includes(m.kind) ? { ...m, allowOther: false } : m);
      if (!v.ok) throw bad(v.message);
      if (v.value === null) throw bad("answer is required. Delete it instead.");
      const { error } = await db.from("aa_answers").update({ answer: v.value, source: "user", updated_at: now().toISOString() }).eq("user_id", uid).eq("question_key", key);
      if (error) throw error;
      res.json({ ok: true, key, answer: v.value });
    }),
  );

  router.delete(
    "/answers/learned/:key",
    writeLimiter,
    wrap("answers/learned/delete", async (req, res) => {
      const key = String(req.params.key || "");
      if (!LEARNED_KEY_RE.test(key)) throw notFound("Answer not found.");
      const { error } = await db.from("aa_answers").delete().eq("user_id", req.user.id).eq("question_key", key);
      if (error) throw error;
      res.json({ ok: true });
    }),
  );

  // GET /supply: the jobs the scheduler would shortlist for this user right now (same hard gates as
  // saas/matching.py, ported in lib/autoapply/supplyMatch.js). When fewer than the pack size (?pack=1..100, default
  // 50) match, it walks the scheduler's broadening ladder (scheduler.broaden_plan: 60 / 90 days, + Pan India +
  // Remote; never another role) and stops at the first step that reaches the pack size, or after the last step. The
  // scheduler applies the same ladder after purchase, so the count is what the pack really draws from.
  router.get(
    "/supply",
    wrap("supply", async (req, res) => {
      const kind = String(req.query.kind || "");
      if (!["service", "product"].includes(kind)) throw bad("kind must be 'service' or 'product'.");
      const wd = req.query.window_days === undefined ? AUTO_APPLY.window_days_default : Number(req.query.window_days);
      if (!Number.isInteger(wd) || wd < 1 || wd > AUTO_APPLY.window_days_max) throw bad(`window_days must be 1..${AUTO_APPLY.window_days_max}.`);
      const pack = req.query.pack === undefined ? 50 : Number(req.query.pack);
      if (!Number.isInteger(pack) || pack < 1 || pack > AUTO_APPLY.wallet.max_size) throw bad(`pack must be 1..${AUTO_APPLY.wallet.max_size}.`);
      const [prof0, answers, profileCountry] = await Promise.all([getProfile(req.user.id), getAnswers(req.user.id), getProfileCountry(req.user.id)]);
      const prof = prof0 ? { ...prof0, profile_country: profileCountry } : { profile_country: profileCountry };
      // only jobs of the user's apply country (US / IN / EU), as the scheduler reads them
      const applyCountry = applyCountryOf((prof0 && prof0.prefs) || {}, answers, profileCountry);
      const prefs = { ...((prof0 && prof0.prefs) || {}), apply_country: applyCountry };
      // the scans below read up to SUPPLY_MAX_ROWS rows each: cached per (user, kind, window, pack, prefs)
      const cacheKey = `${req.user.id}|${kind}|${wd}|${pack}|${JSON.stringify(prefs)}`;
      const hit = supplyCache.get(cacheKey, now().getTime());
      if (hit) return res.json(hit);
      const ctxFor = (p) => supplyUserCtx(prof, answers, p);
      // prefilter titles in SQL (keywords every matching title contains) so the scan stays small; none when the
      // user has no titles (the default engineering pattern) or a title has no safe keyword
      const scan = async (days, users) => {
        const kws = users.every((u) => u.titles.length) ? titleKeywords([...new Set(users.flatMap((u) => u.expanded))]) : null;
        let qb = db
          .from("aa_jobs")
          .select("company, company_key, title, location, country, posted_at, ats")
          .is("closed_at", null)
          .eq("company_kind", kind)
          .in("country", jobCodes(applyCountry))
          .gte("posted_at", new Date(now().getTime() - days * 86400000).toISOString());
        if (kws && kws.length && kws.length <= 120) qb = qb.or(kws.map((k) => `title.ilike.%${k}%`).join(","));
        const { data, error } = await qb.order("posted_at", { ascending: false }).limit(SUPPLY_MAX_ROWS);
        if (error) throw error;
        return data || [];
      };
      const base = ctxFor(prefs);
      let rows = await scan(wd, [base]);
      let jobs = rows.filter((j) => supplyEvaluate(j, base).ok);
      const baseCount = jobs.length;
      let step = 0;
      let reached = { windowDays: wd, changed: [] };
      if (jobs.length < pack) {
        const plans = [];
        const seen = (plan) => `${plan.windowDays}|${plan.changed.join(",")}`;
        for (let s = 1, prev = seen({ windowDays: wd, changed: [] }); s <= BROADEN_MAX; s++) {
          const plan = broadenPlan(s, wd, prefs);
          // a step that changes nothing the count can see (already 90 days, already anywhere) is skipped
          if (seen(plan) === prev) continue;
          prev = seen(plan);
          plans.push({ step: s, plan, user: ctxFor(plan.prefs) });
        }
        if (plans.length) {
          const wide = await scan(Math.max(...plans.map((p) => p.plan.windowDays)), plans.map((p) => p.user));
          for (const p of plans) {
            const since = now().getTime() - p.plan.windowDays * 86400000;
            const got = wide.filter((j) => new Date(j.posted_at).getTime() >= since && supplyEvaluate(j, p.user).ok);
            if (got.length > jobs.length) {
              jobs = got;
              rows = wide;
              step = p.step;
              reached = p.plan;
            }
            if (got.length >= pack) break;
          }
        }
      }
      const by_ats = {};
      for (const j of jobs) by_ats[j.ats] = (by_ats[j.ats] || 0) + 1;
      const out = {
        kind,
        apply_country: applyCountry,
        window_days: wd,
        pack,
        count: jobs.length,
        base_count: baseCount,
        step,
        widened: step ? widenedLabel(reached.changed, reached.windowDays, applyCountry) : null,
        widened_parts: step ? reached.changed : [],
        widened_window_days: reached.windowDays,
        capped: rows.length >= SUPPLY_MAX_ROWS,
        by_ats,
        sample: jobs.slice(0, 25).map(({ company, title, location, posted_at }) => ({ company, title, location, posted_at })),
      };
      supplyCache.set(cacheKey, out, now().getTime());
      res.json(out);
    }),
  );

  // Retired pack purchase: POST /orders and /orders/coupon answer 410 (unless legacyPacks, tests only).
  // /orders/verify stays: a pack paid before the switch must still be recorded (money safety).
  router.post(
    "/orders",
    checkoutLimiter,
    wrap("orders", async (req, res) => {
      if (!legacyPacks) throw packsRetired();
      const must = normMustCompanies(req.body && req.body.must_companies);
      if (!must.ok) throw bad(must.message);
      const order = await createAutoApplyOrder({ db, razorpay, getUserPlan, userId: req.user.id, body: req.body, now: now() });
      if (must.value.length) {
        const { error } = await db.from("aa_batches").update({ must_companies: must.value }).eq("id", order.batch_id).eq("user_id", req.user.id);
        if (error) throw error;
      }
      res.json({ ...order, must_companies: must.value });
    }),
  );

  router.post(
    "/orders/coupon",
    checkoutLimiter,
    wrap("orders/coupon", async (req, res) => {
      if (!legacyPacks) throw packsRetired();
      res.json(await quoteAutoApplyCoupon({ db, userId: req.user.id, body: req.body }));
    }),
  );

  router.post(
    "/orders/verify",
    checkoutLimiter,
    wrap("orders/verify", async (req, res) => {
      const batch = await verifyAutoApplyPayment({ db, razorpay, userId: req.user.id, body: req.body, now: now() });
      res.json({ batch });
    }),
  );

  // Wallet: balance + recent ledger, top-up order, top-up verify
  router.get(
    "/wallet",
    wrap("wallet", async (req, res) => {
      res.json(await walletSummary(db, req.user.id));
    }),
  );

  router.post(
    "/wallet/topup",
    checkoutLimiter,
    wrap("wallet/topup", async (req, res) => {
      res.json(await createTopupOrder({ db, razorpay, userId: req.user.id, body: req.body }));
    }),
  );

  router.post(
    "/wallet/topup/verify",
    checkoutLimiter,
    wrap("wallet/topup/verify", async (req, res) => {
      res.json(await verifyTopup({ db, razorpay, userId: req.user.id, body: req.body }));
    }),
  );

  // Start a batch from the wallet: balance check + hold + status 'shortlisting' in one database transaction.
  router.post(
    "/batches",
    checkoutLimiter,
    wrap("batches/start", async (req, res) => {
      // must-apply companies are not offered any more: every batch is open-ended
      const out = await startBatch({ db, ...planGate(), userId: req.user.id, body: { ...(req.body || {}), must_companies: [] }, must: [], now: now() });
      res.status(201).json(out);
    }),
  );

  // Batches
  router.get(
    "/batches",
    wrap("batches", async (req, res) => {
      const { data, error } = await db
        .from("aa_batches")
        .select("*")
        .eq("user_id", req.user.id)
        .neq("status", "pending_payment")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const batches = data || [];
      // a lightweight live line per ongoing batch (same helper as the batch page; no next-run lookup)
      const LIVE = ["paid", "shortlisting", "review", "running", "paused", "waiting_supply", "waiting_profile", "waiting_funds"];
      const ongoing = batches.filter((b) => LIVE.includes(b.status)).map((b) => b.id);
      if (ongoing.length) {
        try {
          const hist = await statusCountsFor(db, req.user.id, ongoing);
          const counts = await liveCountsFor(db, req.user.id, ongoing, hist, now());
          const engine = await engineState(db).catch(() => "off");
          for (const b of batches) if (counts.has(b.id)) b.live = liveStatus({ batch: b, counts: counts.get(b.id), engine, now: now() });
        } catch (tErr) {
          console.warn("[autoapply/batches] live counts failed:", (tErr && tErr.message) || tErr);
        }
      }
      for (const b of batches) { const r = retriggerFor(b); if (r) b.retrigger = r; b.state = batchState(b); }
      res.json({ batches });
    }),
  );

  router.get(
    "/batches/:id",
    wrap("batch", async (req, res) => {
      const batch = await ownBatch(req.user.id, req.params.id);
      // ?summary=1 -> counts + live line only (cheap poll); else tasks are paginated (?limit<=1000, default 500, ?offset)
      const summaryOnly = req.query.summary === "1" || req.query.summary === "true";
      const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 500));
      const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
      let rows = [];
      if (!summaryOnly) {
        const { data, error } = await db
          .from("aa_tasks")
          .select(TASK_FIELDS)
          .eq("batch_id", batch.id)
          .eq("user_id", req.user.id)
          .order("score", { ascending: false })
          .order("id", { ascending: true })
          .range(offset, offset + limit - 1);
        if (error) throw error;
        rows = data || [];
      }
      // not-applied rows of a finished batch are deleted after 30 days (sql/47); final_counts keeps their numbers.
      // Counts come from a GROUP BY over ALL tasks, not from the (paginated) rows above.
      const histogram = (await statusCountsFor(db, req.user.id, [batch.id])).get(batch.id) || {};
      const counts = batchCounts([], batch.final_counts);
      for (const [st, n] of Object.entries(histogram)) counts[st] = Math.max(Number(n) || 0, counts[st] || 0);
      const taskTotal = Object.values(histogram).reduce((a, n) => a + (Number(n) || 0), 0);
      // the 'received' mail that confirms each applied task, if one arrived (mail db; never fails the page)
      let confirm = new Map();
      const submits = rows.filter((t) => t.status === "applied" && t.submitted_at).map((t) => Date.parse(t.submitted_at)).filter((n) => !Number.isNaN(n));
      if (submits.length) {
        const { data: mails, error: mErr } = await mailDb
          .from("aa_mail_events")
          .select(CONFIRM_MAIL_FIELDS)
          .eq("user_id", req.user.id)
          .eq("category", "received")
          .gte("received_at", new Date(Math.min(...submits) - 10 * 60 * 1000).toISOString())
          .order("received_at", { ascending: true })
          .limit(2000);
        if (mErr) console.warn("[autoapply/batch] confirmation mail lookup failed:", mErr.message || mErr);
        else confirm = matchConfirmationMails(rows, mails || []);
      }
      const tasks = rows.map((t) => {
        const m = confirm.get(t.id);
        return { ...publicTask(t), confirmation_mail: m ? { id: m.id, subject: m.subject || null, from_name: m.from_name || null, received_at: m.received_at } : null };
      });
      // live status line: earliest queued not_before of this batch + the on-demand apply server's state
      const { data: nx } = await db
        .from("aa_tasks")
        .select("not_before")
        .eq("batch_id", batch.id)
        .eq("user_id", req.user.id)
        .eq("status", "queued")
        .order("not_before", { ascending: true })
        .limit(1);
      const usage = await usageFor(db, req.user.id, now()).catch(() => null);
      const live = liveStatus({
        batch,
        counts: ["completed", "finished_partial", "expired", "cancelled"].includes(batch.status) ? counts : (await liveCountsFor(db, req.user.id, [batch.id], new Map([[batch.id, counts]]), now())).get(batch.id),
        nextAt: (nx && nx[0] && nx[0].not_before) || null,
        engine: await engineState(db),
        dailyCapReached: !!usage && usage.today_applied >= usage.daily_cap,
        now: now(),
      });
      const { final_counts: _finalCounts, ...batchOut } = batch; // internal retention snapshot, already merged into counts
      res.json({ batch: batchOut, counts, live, tasks, task_total: taskTotal, offset, has_more: !summaryOnly && offset + rows.length < taskTotal, retrigger: retriggerFor(batch), state: batchState(batch) });
    }),
  );

  // No approval step any more: batches go straight from matching to applying (the scheduler, sql/62). An old batch
  // still in 'review' is released by the scheduler when its review window ends (sql/62 ends them all now).

  // "Your answers": every question the bot answered in a batch, editable with the site's own options
  router.use(createAutoApplyAnswersRouter({ db, ownBatch, writeLimiter, now }));

  router.post(
    "/batches/:id/pause",
    writeLimiter,
    wrap("batch/pause", async (req, res) => {
      const batch = await ownBatch(req.user.id, req.params.id);
      const updated = await updateBatchIf(batch, ["paid", "shortlisting", "review", "running", "waiting_supply", "waiting_profile", "waiting_funds"], { status: "paused" });
      if (batch.status === "waiting_profile") await closeProfileItemIfIdle(req.user.id);
      res.json({ batch: updated });
    }),
  );

  router.post(
    "/batches/:id/resume",
    writeLimiter,
    wrap("batch/resume", async (req, res) => {
      const batch = await ownBatch(req.user.id, req.params.id);
      if (batch.rate_paise) await assertActivePlan(planGate(), req.user.id); // wallet batch: lapsed plan can't continue while a plan is required
      const inReview = batch.review_until && new Date(batch.review_until).getTime() > now().getTime();
      // a legacy parked cancel (before Cancel became Pause) is simply dropped: resume any time
      res.json({ batch: await updateBatchIf(batch, ["paused"], { status: inReview ? "review" : "running", cancel_requested_at: null }) });
    }),
  );

  // Restart a batch that stopped early (finished_partial / waiting_supply / waiting_profile / expired) while it has
  // credits left: back to 'shortlisting' with a fresh 30-day validity. Wallet batches need an active Pro/Max plan (while required) and
  // a balance of at least one application. Owner only; rate limited (a restart re-runs the whole shortlist).
  router.post(
    "/batches/:id/restart",
    restartLimiter,
    writeLimiter,
    wrap("batch/restart", async (req, res) => {
      const batch = await ownBatch(req.user.id, req.params.id);
      const updated = await restartBatch({ db, ...planGate(), userId: req.user.id, batch, now: now() });
      res.json({ batch: updated, state: batchState(updated) });
    }),
  );

  // Cancel. Owner policy: a bought batch is never refunded; we keep going until every application is submitted.
  // So for a paid batch "Cancel" is a Pause (no task touched, resume any time, no refund). Only an unpaid order
  // (pending_payment) is really cancelled. Refunds for payment errors / legal reasons: admins only
  // (POST /admin/batches/:id/refund).
  router.post(
    "/batches/:id/cancel",
    writeLimiter,
    wrap("batch/cancel", async (req, res) => {
      const batch = await ownBatch(req.user.id, req.params.id);
      if (batch.status === "pending_payment") {
        return res.json({ batch: await updateBatchIf(batch, ["pending_payment"], { status: "cancelled" }), paused: false });
      }
      // already stopped (double click / retry, or a closed batch): 200 with the row as it is
      if (["cancelled", "completed", "finished_partial", "expired", "refund_due", "refunding", "refunded"].includes(batch.status)
          || (batch.status === "paused" && batch.rate_paise == null)) {
        return res.json({ batch, paused: batch.status === "paused" });
      }
      const pausable = ["paid", "shortlisting", "review", "running", "waiting_supply", "waiting_profile", "waiting_funds"];
      if (batch.rate_paise != null) {
        // wallet batch: Stop really ends it. The scheduler cancels what is still queued and returns the unused
        // hold to the wallet once no application is mid-flight (applications already submitted stay charged).
        const updated = await updateBatchIf(batch, [...pausable, "paused"], { status: "cancelled" });
        if (batch.status === "waiting_profile") await closeProfileItemIfIdle(req.user.id);
        return res.json({ batch: updated, paused: false, stopped: true });
      }
      const updated = await updateBatchIf(batch, pausable, { status: "paused" });
      if (batch.status === "waiting_profile") await closeProfileItemIfIdle(req.user.id);
      res.json({ batch: updated, paused: true });
    }),
  );

  // Admin-only manual refund (payment error / legal). Never user-facing. Cancels what is left of the batch and
  // queues it for the refunds cron with refund_approved_at set (the only non-payment-safety refund it processes).
  router.post(
    "/admin/batches/:id/refund",
    writeLimiter,
    wrap("admin/refund", async (req, res) => {
      if (!isAdminUser(req.user, getEnv)) throw new AAError(403, "forbidden", "Admins only.");
      if (!UUID_RE.test(String(req.params.id))) throw notFound("Run not found.");
      const reason = typeof (req.body && req.body.reason) === "string" ? req.body.reason.replace(/\s+/g, " ").trim() : "";
      if (reason.length < 5 || reason.length > 300) throw bad("reason (5-300 characters) is required: why is this refunded?");
      if (!(req.body && req.body.confirm === true)) throw bad("Send confirm: true to queue the refund.");
      const { data: batch, error } = await db.from("aa_batches").select("*").eq("id", req.params.id).maybeSingle();
      if (error) throw error;
      if (!batch) throw notFound("Run not found.");
      if (["refund_due", "refunding", "refunded"].includes(batch.status)) return res.json({ batch, already: true });
      if (batch.rate_paise != null) throw new AAError(409, "wallet_batch", "Wallet runs are not refunded to the card: unused money returns to the wallet automatically.");
      if (!batch.purchased_at) throw new AAError(409, "invalid_state", "This run was never paid; there is nothing to refund.");
      const { error: tErr } = await db
        .from("aa_tasks")
        .update({ status: "cancelled", reason_code: "batch_refunded" })
        .eq("batch_id", batch.id)
        .in("status", ["shortlisted", "queued", "failed"]);
      if (tErr) throw tErr;
      // needs_you tasks too, except 'verify_submission' (it may already be submitted: the credit count must stay honest)
      const { data: ny, error: nyErr } = await db.from("aa_tasks").select("id, reason_code").eq("batch_id", batch.id).eq("status", "needs_you");
      if (nyErr) throw nyErr;
      const nyIds = (ny || []).filter((t) => t.reason_code !== "verify_submission").map((t) => t.id);
      if (nyIds.length) {
        const { error: e2 } = await db.from("aa_tasks").update({ status: "cancelled", reason_code: "batch_refunded" }).in("id", nyIds).eq("status", "needs_you");
        if (e2) throw e2;
        const { error: e3 } = await db.from("aa_needs_you").update({ resolved_at: now().toISOString(), resolution: "expired" }).in("task_id", nyIds).is("resolved_at", null);
        if (e3) throw e3;
      }
      const { data: won, error: uErr } = await db
        .from("aa_batches")
        .update({ status: "refund_due", refund_approved_at: now().toISOString(), refund_approved_by: req.user.id, refund_reason: `admin: ${reason}`, cancel_requested_at: null })
        .eq("id", batch.id)
        .eq("status", batch.status)
        .select("*");
      if (uErr) throw uErr;
      if (!won || !won[0]) throw new AAError(409, "invalid_state", "This run changed meanwhile; reload and retry.");
      console.warn(`[autoapply] admin ${req.user.id} queued a refund for batch ${batch.id}: ${reason}`);
      res.json({ batch: won[0] });
    }),
  );

  // Proof of application: a 5-minute signed URL for the screenshot the worker saved after submitting
  // ('aa-proof/<user_id>/<task_id>.png', private bucket, service-role storage client).
  router.get(
    "/batches/:id/tasks/:taskId/proof",
    wrap("task/proof", async (req, res) => {
      const uid = req.user.id;
      const batch = await ownBatch(uid, req.params.id);
      if (!UUID_RE.test(String(req.params.taskId))) throw notFound("Task not found.");
      const { data: task, error } = await db
        .from("aa_tasks")
        .select("id, user_id, batch_id, proof_path")
        .eq("id", req.params.taskId)
        .eq("batch_id", batch.id)
        .eq("user_id", uid)
        .maybeSingle();
      if (error) throw error;
      if (!task) throw notFound("Task not found.");
      const path = String(task.proof_path || "");
      // belt and braces: the object must sit under the owner's folder
      if (!path || !path.startsWith(`${uid}/`) || path.includes("..")) throw notFound("No proof saved for this application.");
      const { data: signed, error: sErr } = await db.storage.from(PROOF_BUCKET).createSignedUrl(path, PROOF_URL_TTL_S);
      if (sErr || !signed || !signed.signedUrl) {
        if (sErr) console.warn("[autoapply/proof] sign failed:", sErr.message || sErr);
        throw notFound("No proof saved for this application.");
      }
      res.set("Cache-Control", "no-store");
      res.json({ url: signed.signedUrl, expires_in: PROOF_URL_TTL_S });
    }),
  );

  // Must-apply companies are no longer offered (batches are open-ended).
  router.put(
    "/batches/:id/must-companies",
    writeLimiter,
    wrap("batch/must-companies", async () => {
      throw new AAError(410, "gone", "Must-apply companies are no longer available.");
    }),
  );

  // Company names for the must-apply autocomplete (open jobs only).
  router.get(
    "/companies/suggest",
    wrap("companies/suggest", async (req, res) => {
      const term = companyTerm(req.query.q).slice(0, 80);
      if (term.length < 2) return res.json({ companies: [] });
      let qb = db.from("aa_jobs").select("company").is("closed_at", null).ilike("company", `%${term}%`);
      const kind = req.query.kind ? String(req.query.kind) : "";
      if (kind) {
        if (!["service", "product"].includes(kind)) throw bad("kind must be 'service' or 'product'.");
        qb = qb.eq("company_kind", kind);
      }
      // trigram index idx_aa_jobs_company_trgm (sql/27) serves the ILIKE; 200 rows are plenty for 10 names
      const { data, error } = await qb.limit(200);
      if (error) throw error;
      const seen = new Map();
      const want = term.toLowerCase();
      for (const r of data || []) {
        const c = r.company && String(r.company).trim();
        if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
      }
      const companies = [...seen.values()]
        .sort((a, b) => Number(!a.toLowerCase().startsWith(want)) - Number(!b.toLowerCase().startsWith(want)) || a.localeCompare(b))
        .slice(0, 10);
      res.json({ companies });
    }),
  );

  router.post(
    "/batches/:id/tasks/:taskId/remove",
    writeLimiter,
    wrap("task/remove", async (req, res) => {
      const batch = await ownBatch(req.user.id, req.params.id);
      if (batch.status !== "review") throw new AAError(409, "invalid_state", "Jobs can only be removed while this run is in review.");
      if (!UUID_RE.test(String(req.params.taskId))) throw notFound("Task not found.");
      const { data, error } = await db
        .from("aa_tasks")
        .update({ status: "removed", reason_code: "removed_by_user" })
        .eq("id", req.params.taskId)
        .eq("batch_id", batch.id)
        .eq("user_id", req.user.id)
        .eq("status", "shortlisted")
        .select(TASK_FIELDS);
      if (error) throw error;
      if (!data || !data[0]) {
        const { data: t } = await db.from("aa_tasks").select(TASK_FIELDS).eq("id", req.params.taskId).eq("batch_id", batch.id).maybeSingle();
        if (!t) throw notFound("Task not found.");
        if (t.status === "removed") return res.json({ task: publicTask(t) });
        throw new AAError(409, "invalid_state", `Task is '${t.status}'; only shortlisted jobs can be removed.`);
      }
      res.json({ task: publicTask(data[0]) });
    }),
  );

  // Needs-you
  // Items accumulate silently while their batch works; only "ready" ones are listed (the batch's other work is
  // done or blocked only on needs-you, the batch is not working, or the item is 3+ days old). ?all=1 lists all.
  router.get(
    "/needs-you",
    wrap("needs-you", async (req, res) => {
      // questions show as soon as they come in (no holding back until the batch is idle)
      const { items: ready, tasks: byId, accumulating } = await readyItems({ db, userId: req.user.id, now: now(), all: true });
      const items = [...ready].reverse().slice(0, 200); // newest first, as before
      // unique_count: what the user actually has to answer (the same question asked by 5 jobs counts once), for banners
      const uf = buildForm(ready, byId, {});
      res.json({
        accumulating,
        unique_count: uf.fields.length + uf.sites.length + uf.unconfirmed.length + (uf.profile ? 1 : 0),
        unique_questions: uf.fields.length,
        items: items.map((i) => {
          const t = (i.task_id && byId.get(i.task_id)) || null;
          return {
            id: i.id,
            kind: i.kind,
            payload: i.payload || {},
            task_id: i.task_id || null,
            batch_id: i.batch_id || (i.payload && i.payload.batch_id) || null,
            task:
              t || i.task_id
                ? { company: (t && t.company) || null, title: (t && t.title) || null, apply_url: (t && t.apply_url) || (i.payload && i.payload.apply_url) || null }
                : null,
            created_at: i.created_at,
          };
        }),
      });
    }),
  );

  // Consolidated needs-you: ONE form with everything missing across the ready items (lib/autoapply/needsYouForm.js).
  //   GET  /needs-you/form -> { fields[], sites[], unconfirmed[], profile, item_count, accumulating }
  //   POST /needs-you/form   { answers: {fieldId: value}, sites: {siteId: 'done'}, manual: {itemId: 'applied'|'skip'},
  //                            unconfirmed: {itemId: 'yes'|'no'} } -> { result, ...the form rebuilt }
  const loadNeedsYouForm = async (uid) => {
    const { items, tasks, accumulating } = await readyItems({ db, userId: uid, now: now(), all: true });
    const answers = await getAnswers(uid);
    return { items, accumulating, form: buildForm(items, tasks, answers || {}) };
  };
  const formBody = ({ items, accumulating, form }) => ({ ...publicForm(form), item_count: items.filter((i) => i.kind !== "profile").length, accumulating });

  router.get(
    "/needs-you/form",
    wrap("needs-you/form", async (req, res) => {
      res.set("Cache-Control", "no-store");
      res.json(formBody(await loadNeedsYouForm(req.user.id)));
    }),
  );

  router.post(
    "/needs-you/form",
    writeLimiter,
    wrap("needs-you/form/save", async (req, res) => {
      const uid = req.user.id;
      if (!jsonSizeOk(req.body)) throw new AAError(413, "too_large", "That form is too large.");
      const cur = await loadNeedsYouForm(uid);
      let parsed;
      try {
        parsed = parseSubmission(cur.form, req.body);
      } catch (e) {
        if (e && e.status === 400) throw bad(e.message);
        throw e;
      }
      const result = await applySubmission({ db, userId: uid, form: cur.form, parsed, items: cur.items, now: now() });
      res.json({ result, ...formBody(await loadNeedsYouForm(uid)) });
    }),
  );

  router.post(
    "/needs-you/:id",
    writeLimiter,
    wrap("needs-you/resolve", async (req, res) => {
      const uid = req.user.id;
      const id = req.params.id;
      if (!UUID_RE.test(String(id))) throw notFound("Item not found.");
      const { action, answer } = req.body || {};
      const VERIFY_ACTIONS = ["confirm_submitted", "not_submitted"];
      if (!["done", "answer", "dismiss", ...VERIFY_ACTIONS].includes(action)) {
        throw bad("action must be 'done', 'answer', 'dismiss', 'confirm_submitted' or 'not_submitted'.");
      }
      const { data: item, error } = await db.from("aa_needs_you").select("*").eq("id", id).eq("user_id", uid).maybeSingle();
      if (error) throw error;
      if (!item) throw notFound("Item not found.");
      const resolution = { done: "done_by_user", answer: "answered", dismiss: "dismissed", confirm_submitted: "done_by_user", not_submitted: "dismissed" }[action];
      const verify = isVerifyItem(item);
      if (item.resolved_at) {
        // a retry of the same action (e.g. the response was lost) is a success, not a conflict
        if (item.resolution === resolution) return res.json({ item });
        throw new AAError(409, "already_resolved", "This item is already resolved.");
      }
      if (item.kind === "profile" && action !== "dismiss") {
        throw new AAError(409, "invalid_action", "Complete your profile; this item closes on its own once it is complete.");
      }
      // "did this application go through?" items (worker lease expired while submitting, sql/27b)
      if (VERIFY_ACTIONS.includes(action) && !(verify && item.task_id)) {
        throw new AAError(409, "invalid_action", "Only 'check this application' items take confirm_submitted / not_submitted.");
      }
      if (verify && (action === "done" || action === "answer")) {
        throw new AAError(409, "invalid_action", "Tell us whether the application went through: confirm_submitted or not_submitted.");
      }

      let key = null;
      let value = null;
      let meta = null;
      if (action === "answer") {
        const payload = item.payload || {};
        const given = [req.body.key, payload.question_key, payload.key].find((k) => typeof k === "string" && isValidKey(k));
        const label = payload.question || payload.label;
        key = given || (label ? learnedKey(label) : null);
        if (!key) throw bad("This item has no question to answer.");
        // a learned question is validated by the kind it was asked as (number / email / tel / url / date / options + Other)
        const info = LEARNED_KEY_RE.test(key) ? metaFromItem({ ...item, payload }) : null;
        if (req.body.remember !== undefined && typeof req.body.remember !== "boolean") throw bad("remember must be true or false.");
        meta = info && info.meta ? { ...info.meta, ...(req.body.remember === false ? { once: true } : {}) } : null;
        const v = validateAnswer(key, answer, meta);
        if (!v.ok) throw bad(v.message);
        if (v.value === null) throw bad("answer is required.");
        value = v.value;
      }

      // Side effects first (each idempotent), the item's resolved flag LAST: if anything fails midway the item is
      // still open and the same request can simply be retried.
      if (action === "answer") {
        const { error: aErr } = await db
          .from("aa_answers")
          .upsert({ user_id: uid, question_key: key, answer: value, source: "user", updated_at: now().toISOString(), ...(meta ? { meta } : {}) }, { onConflict: "user_id,question_key" });
        if (aErr) throw aErr;
      }
      if (action === "confirm_submitted") {
        const r = await confirmSubmitted({ db, taskId: item.task_id, userId: uid, now: now() });
        if (!r.ok && r.error === "not_found") throw notFound("Task not found.");
        if (!r.ok) throw new AAError(409, "invalid_state", `Task is '${r.status}'; it can no longer be confirmed.`);
      } else if (action === "not_submitted") {
        const r = await notSubmitted({ db, taskId: item.task_id, userId: uid, now: now() });
        if (!r.ok) throw notFound("Task not found.");
      } else if (item.task_id) {
        const taskPatch =
          action === "answer"
            ? { status: "skipped", claimed_by: null, claimed_at: null, lease_until: null } // answer saved for the next applications; no retry
            : { status: "skipped", reason_code: action === "done" ? "done_by_user" : "dismissed" };
        const { error: tErr } = await db
          .from("aa_tasks")
          .update(taskPatch)
          .eq("id", item.task_id)
          .eq("user_id", uid)
          .eq("status", "needs_you");
        if (tErr) throw tErr;
      }

      const { data: claimed, error: cErr } = await db
        .from("aa_needs_you")
        .update({ resolved_at: now().toISOString(), resolution })
        .eq("id", id)
        .eq("user_id", uid)
        .is("resolved_at", null)
        .select("*");
      if (cErr) throw cErr;
      let out = claimed && claimed[0];
      if (!out) {
        // resolved concurrently: same action -> success, else conflict
        const { data: again, error: rErr } = await db.from("aa_needs_you").select("*").eq("id", id).eq("user_id", uid).maybeSingle();
        if (rErr) throw rErr;
        if (!again || again.resolution !== resolution) throw new AAError(409, "already_resolved", "This item is already resolved.");
        out = again;
      }
      out = { ...out };
      if (key) out.answer_key = key;
      let task = null;
      if (item.task_id) {
        const { data: t, error: tErr } = await db.from("aa_tasks").select(TASK_FIELDS).eq("id", item.task_id).eq("user_id", uid).maybeSingle();
        if (tErr) throw tErr;
        task = t ? publicTask(t) : null;
      }
      res.json({ item: out, task });
    }),
  );

  // Inbox (mail db). ?tab=important|all|codes &category= &kind= &company= &unread=1 &q= &before=<received_at ISO> &limit=
  router.get(
    "/inbox",
    wrap("inbox", async (req, res) => {
      const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
      const tab = String(req.query.tab || "all");
      if (!["important", "all", "codes"].includes(tab)) throw bad("tab must be important, all or codes.");
      const build = (fields) => {
      let qb = mailDb.from("aa_mail_events").select(fields).eq("user_id", req.user.id);
      if (INBOX_TABS[tab]) qb = qb.eq("category", INBOX_TABS[tab]);
      if (req.query.category) {
        const c = String(req.query.category);
        if (!INBOX_CATEGORIES.includes(c)) throw bad(`category must be one of ${INBOX_CATEGORIES.join(", ")}.`);
        qb = qb.eq("category", c);
      }
      if (req.query.kind) {
        const k = String(req.query.kind);
        if (!INBOX_KINDS.includes(k)) throw bad(`kind must be one of ${INBOX_KINDS.join(", ")}.`);
        qb = qb.eq("kind", k);
      }
      const company = companyTerm(req.query.company);
      if (company) qb = qb.ilike("company", `%${company}%`);
      if (req.query.unread === "1" || req.query.unread === "true") qb = qb.is("read_at", null);
      const term = searchTerm(req.query.q);
      if (term) qb = qb.or(`subject.ilike.%${term}%,sender.ilike.%${term}%,from_name.ilike.%${term}%,company.ilike.%${term}%,text_excerpt.ilike.%${term}%`);
      if (req.query.before !== undefined && req.query.before !== "") {
        if (Number.isNaN(Date.parse(String(req.query.before)))) throw bad("before must be an ISO timestamp.");
        qb = qb.lt("received_at", new Date(String(req.query.before)).toISOString());
      }
      return qb.order("received_at", { ascending: false }).limit(limit + 1);
      };
      let { data, error } = await build(withDetails(INBOX_LIST_FIELDS));
      if (missingDetails(error)) ({ data, error } = await build(INBOX_LIST_FIELDS));
      if (error) throw error;
      const rows = data || [];
      const mails = rows.slice(0, limit);
      res.json({ mails, next_before: rows.length > limit ? mails[mails.length - 1].received_at : null });
    }),
  );

  // Unread interview / assessment / offer / rejection / other important mail: the nav badge.
  router.get(
    "/inbox/unread",
    wrap("inbox/unread", async (req, res) => {
      const unread = () =>
        mailDb.from("aa_mail_events").select("id", { count: "exact", head: true }).eq("user_id", req.user.id).in("category", NOTIFY_CATEGORIES).is("read_at", null);
      const { count, error } = await unread();
      if (error) throw error;
      const by_kind = {};
      if (count) {
        // breakdown from the newest 200 unread only (the badge shows the total; the split is a hint)
        const { data, error: kErr } = await mailDb
          .from("aa_mail_events")
          .select("kind, category")
          .eq("user_id", req.user.id)
          .in("category", NOTIFY_CATEGORIES)
          .is("read_at", null)
          .order("received_at", { ascending: false })
          .limit(200);
        if (kErr) throw kErr;
        for (const r of data || []) {
          const k = r.kind || (r.category === "rejected" ? "rejection" : "other");
          by_kind[k] = (by_kind[k] || 0) + 1;
        }
      }
      res.json({ count: count || 0, by_kind });
    }),
  );

  router.post(
    "/inbox/read-all",
    writeLimiter,
    wrap("inbox/read-all", async (req, res) => {
      const { data, error } = await mailDb
        .from("aa_mail_events")
        .update({ read_at: now().toISOString() })
        .eq("user_id", req.user.id)
        .is("read_at", null)
        .select("id");
      if (error) throw error;
      res.json({ ok: true, count: (data || []).length });
    }),
  );

  // Distinct companies in the user's mail, for the company filter (most recent first).
  router.get(
    "/inbox/companies",
    wrap("inbox/companies", async (req, res) => {
      const { data, error } = await mailDb
        .from("aa_mail_events")
        .select("company, received_at")
        .eq("user_id", req.user.id)
        .order("received_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      const seen = new Map();
      for (const r of data || []) {
        const c = r.company && String(r.company).trim();
        if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
      }
      res.json({ companies: [...seen.values()].slice(0, 300) });
    }),
  );

  // Opening a mail marks it read.
  router.get(
    "/inbox/:id",
    wrap("inbox/detail", async (req, res) => {
      if (!/^\d{1,18}$/.test(String(req.params.id))) throw notFound("Message not found.");
      const one = (fields) => mailDb.from("aa_mail_events").select(fields).eq("id", Number(req.params.id)).eq("user_id", req.user.id).maybeSingle();
      let { data, error } = await one(withDetails(INBOX_DETAIL_FIELDS));
      if (missingDetails(error)) ({ data, error } = await one(INBOX_DETAIL_FIELDS));
      if (error) throw error;
      if (!data) throw notFound("Message not found.");
      if (!data.read_at) {
        const readAt = now().toISOString();
        const { error: rErr } = await mailDb.from("aa_mail_events").update({ read_at: readAt }).eq("id", data.id).eq("user_id", req.user.id).is("read_at", null);
        if (rErr) console.warn("[autoapply/inbox] mark read failed:", rErr.message || rErr);
        else data.read_at = readAt;
      }
      let interview = null;
      if (data.kind === "interview") {
        const { data: iv, error: iErr } = await mailDb.from("aa_interviews").select(INTERVIEW_FIELDS).eq("mail_event_id", data.id).eq("user_id", req.user.id).maybeSingle();
        if (iErr) console.warn("[autoapply/inbox] interview lookup failed:", iErr.message || iErr);
        else interview = iv || null;
      }
      res.json({ mail: data, interview });
    }),
  );

  // Interviews extracted from mail (mail db). Newest first; the client splits upcoming / past / time not set.
  router.get(
    "/interviews",
    wrap("interviews", async (req, res) => {
      const { data, error } = await mailDb
        .from("aa_interviews")
        .select(INTERVIEW_FIELDS)
        .eq("user_id", req.user.id)
        .order("created_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      const rows = data || [];
      const ids = [...new Set(rows.map((r) => r.mail_event_id))];
      const mails = new Map();
      if (ids.length) {
        const { data: ms, error: mErr } = await mailDb
          .from("aa_mail_events")
          .select("id, subject, sender, from_name, received_at, read_at, kind")
          .eq("user_id", req.user.id)
          .in("id", ids);
        if (mErr) throw mErr;
        for (const m of ms || []) mails.set(m.id, m);
      }
      // an interview row whose mail is no longer filed as an interview (re-classified) is not shown
      const keep = rows.filter((r) => { const m = mails.get(r.mail_event_id); return !m || m.kind === "interview"; });
      res.json({ interviews: keep.map((r) => ({ ...r, mail: mails.get(r.mail_event_id) || null })), now: now().toISOString() });
    }),
  );

  // Web push subscriptions (main db). Disabled (key: null) when VAPID env is unset.
  router.get("/push/key", (_req, res) => {
    const cfg = vapidConfig(getEnv);
    res.json({ enabled: !!cfg, key: cfg ? cfg.publicKey : null });
  });

  router.post(
    "/push/subscribe",
    writeLimiter,
    wrap("push/subscribe", async (req, res) => {
      const b = req.body || {};
      const endpoint = b.endpoint;
      const keys = b.keys || {};
      const p256dh = keys.p256dh || b.p256dh;
      const auth = keys.auth || b.auth;
      if (!isAllowedPushEndpoint(endpoint)) throw bad("endpoint must be an https URL of a browser push service.");
      if (typeof p256dh !== "string" || typeof auth !== "string" || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
        throw bad("keys.p256dh and keys.auth are required.");
      }
      const owned = () => new AAError(409, "endpoint_owned", "This device is subscribed for another account; unsubscribe there first.");
      const { data: have, error: hErr } = await db.from("aa_push_subscriptions").select("id, user_id, p256dh, auth").eq("endpoint", endpoint).maybeSingle();
      if (hErr) throw hErr;
      if (have && have.user_id !== req.user.id) {
        // Another account signed in on the same browser. Only that browser knows both keys, so matching keys prove it
        // is the same device: the alerts move to the account in use now. Anything else stays refused.
        if (have.p256dh !== p256dh || have.auth !== auth) throw owned();
        const { data, error } = await db
          .from("aa_push_subscriptions")
          .update({ user_id: req.user.id })
          .eq("id", have.id)
          .eq("user_id", have.user_id)
          .select("id, endpoint, created_at");
        if (error) throw error;
        if (!data || !data[0]) throw owned();
        return res.json({ ok: true, subscription: data[0] });
      }
      let row;
      if (have) {
        // own device: refresh the keys (only where the row is still ours)
        const { data, error } = await db
          .from("aa_push_subscriptions")
          .update({ p256dh, auth })
          .eq("endpoint", endpoint)
          .eq("user_id", req.user.id)
          .select("id, endpoint, created_at");
        if (error) throw error;
        if (!data || !data[0]) throw owned();
        row = data[0];
      } else {
        const { count, error: cErr } = await db.from("aa_push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", req.user.id);
        if (cErr) throw cErr;
        if ((count || 0) >= 20) throw new AAError(409, "too_many_subscriptions", "Too many devices subscribed; turn off notifications on one first.");
        // plain insert: a concurrent insert of the same endpoint by another user fails on the unique index
        const { data, error } = await db
          .from("aa_push_subscriptions")
          .insert({ user_id: req.user.id, endpoint, p256dh, auth })
          .select("id, endpoint, created_at");
        if (error) {
          if (error.code === "23505" || /duplicate key/i.test(String(error.message || ""))) throw owned();
          throw error;
        }
        row = data && data[0];
      }
      res.json({ ok: true, subscription: row || { endpoint } });
    }),
  );

  router.post(
    "/push/unsubscribe",
    writeLimiter,
    wrap("push/unsubscribe", async (req, res) => {
      const endpoint = req.body && req.body.endpoint;
      if (typeof endpoint !== "string" || !endpoint || endpoint.length > 2000) throw bad("endpoint is required.");
      const { error } = await db.from("aa_push_subscriptions").delete().eq("user_id", req.user.id).eq("endpoint", endpoint);
      if (error) throw error;
      res.json({ ok: true });
    }),
  );

  // Reply rates over the last 90 days, in total and per role family (tasks: main db; mail + interviews: mail db).
  router.get(
    "/stats/replies",
    wrap("stats/replies", async (req, res) => {
      const uid = req.user.id;
      const at = now();
      const hit = statsCache.get(uid, at.getTime());
      if (hit) return res.json(hit);
      const since = new Date(at.getTime() - STATS_WINDOW_DAYS * 86400000).toISOString();
      // bounded: newest STATS_MAX_ROWS of each (a 90-day window rarely holds more), cached 5 min per user
      const [t, m, iv] = await Promise.all([
        db.from("aa_tasks").select("id, company, title, status, submitted_at").eq("user_id", uid).eq("status", "applied").gte("submitted_at", since).order("submitted_at", { ascending: false }).limit(STATS_MAX_ROWS),
        mailDb.from("aa_mail_events").select("id, company, category, kind, received_at").eq("user_id", uid).in("category", ["rejected", "important", "other"]).gte("received_at", since).order("received_at", { ascending: false }).limit(STATS_MAX_ROWS),
        mailDb.from("aa_interviews").select("mail_event_id, company").eq("user_id", uid).gte("created_at", since).order("created_at", { ascending: false }).limit(STATS_MAX_ROWS),
      ]);
      for (const r of [t, m, iv]) if (r.error) throw r.error;
      const out = replyStats({ tasks: t.data || [], mails: m.data || [], interviews: iv.data || [], now: at });
      statsCache.set(uid, out, at.getTime());
      res.json(out);
    }),
  );

  // Admin only (AA_ADMIN_EMAILS / AA_ADMIN_USER_IDS): heartbeats of discovery / scheduler / workers (aa_health).
  router.get(
    "/admin/health",
    wrap("admin/health", async (req, res) => {
      if (!isAdminUser(req.user, getEnv)) throw new AAError(403, "forbidden", "Admins only.");
      const { data, error } = await db.from("aa_health").select("component, last_seen, status, stats, updated_at").order("component", { ascending: true }).limit(500);
      if (error) throw error;
      res.set("Cache-Control", "no-store");
      res.json(healthSummary(data || [], now()));
    }),
  );

  // Accounts
  router.get(
    "/accounts",
    wrap("accounts", async (req, res) => {
      const { data, error } = await db
        .from("aa_portal_accounts")
        .select("tenant_host, login_email, status, created_at, last_used_at")
        .eq("user_id", req.user.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      res.json({ accounts: data || [] });
    }),
  );

  router.post(
    "/accounts/reveal",
    revealLimiter,
    wrap("accounts/reveal", async (req, res) => {
      // recent sign-in required: the newest amr authentication must be at most 10 minutes old (the client signs
      // in again right before revealing; a plain session refresh does not count)
      const age = authAgeS(req.authToken, now().getTime());
      if (age === null || age > reauthMaxAgeS || age < -300) {
        throw new AAError(401, "reauth_required", "Confirm it's you: sign in again to reveal saved passwords.");
      }
      const host = req.body && req.body.tenant_host;
      if (typeof host !== "string" || !host.trim() || host.length > 255) throw bad("tenant_host is required.");
      const { data: acct, error } = await db
        .from("aa_portal_accounts")
        .select("tenant_host, secret_ciphertext")
        .eq("user_id", req.user.id)
        .eq("tenant_host", host.trim())
        .maybeSingle();
      if (error) throw error;
      if (!acct) throw notFound("No saved account for that site.");
      let password;
      try {
        password = decryptSecret(acct.secret_ciphertext, req.user.id, acct.tenant_host, vaultKey ? { key: vaultKey } : {});
      } catch (e) {
        if (e.code === "vault_unconfigured") throw new AAError(503, "vault_unconfigured", "Password vault is not configured.");
        throw new AAError(500, "decrypt_failed", "Could not decrypt this password.");
      }
      console.log(`[autoapply/reveal] user=${req.user.id} host=${acct.tenant_host} at=${now().toISOString()}`);
      res.set("Cache-Control", "no-store");
      res.json({ password });
    }),
  );

  // Unknown /api/autoapply/* path -> contract-shaped 404 (never the SPA HTML).
  router.use((_req, res) => res.status(404).json({ error: { code: "not_found", message: "Unknown AutoApply endpoint." } }));
  return router;
}

// ── inbound mail ────────────────────────────────────────────────────────────
const authEmailOf = async (uid) => {
  const { data } = await supabaseAdmin.auth.admin.getUserById(uid);
  return (data && data.user && data.user.email) || null;
};

/** A confirmed interview / test / offer / request: phone push and (not for a request) an email, at once. */
export async function announceMail({ db, mailDb, event, prefs = {}, sendPush = sendPushForMail, resend = realResend, getAuthEmail = authEmailOf, baseUrl }) {
  if (!event || !event.user_id || !INSTANT_KINDS.includes(event.kind)) return { push: null, email: null };
  const [push, email] = await Promise.all([
    sendPush({ db, event, userId: event.user_id, prefs: normAlertPrefs(prefs) }),
    sendInstantEmail({ db, mailDb, resend, event, getAuthEmail, baseUrl }).catch((e) => { console.error("[autoapply/instant]", (e && e.message) || String(e)); return null; }),
  ]);
  console.log("[autoapply] mail announced", JSON.stringify({ mail: event.id, kind: event.kind, push: push && (push.skipped || push.sent), email: email && (email.skipped || email.sent) }));
  return { push, email };
}

/** Every 5 min: read the mail that could not be read on arrival, then announce it. */
export async function runMailReader(deps = {}) {
  const db = deps.db || supabaseAdmin;
  const mailDb = deps.mailDb || (deps.db ? deps.db : realMailDb);
  return settlePendingMail({
    mailDb, reader: deps.reader || mailReader(), now: deps.now,
    onSettled: async (event) => {
      if (Date.now() - Date.parse(event.received_at) > 2 * 86_400_000) return;    // old mail read again: no late alert
      const { data } = await db.from("aa_profiles").select("alert_prefs").eq("user_id", event.user_id).maybeSingle();
      await announceMail({ ...deps, db, mailDb, event, prefs: (data && data.alert_prefs) || {} });
    },
  });
}

export function createInboundHandler(deps = {}) {
  const db = deps.db || supabaseAdmin;
  const mailDb = deps.mailDb || (deps.db ? deps.db : realMailDb);
  const getSecret = deps.getSecret || (() => process.env.AA_INBOUND_SECRET);
  const nowS = deps.nowS || (() => Math.floor(Date.now() / 1000));
  const sendPush = deps.sendPush || sendPushForMail;
  const forwardOn = !!cloudflareAddresses(deps.env || process.env);
  // tests inject their own db and get the keyword rules unless they pass a reader
  const reader = deps.reader !== undefined ? deps.reader : deps.db ? null : mailReader();

  return async function inboundEmail(req, res) {
    const raw = Buffer.isBuffer(req.body) ? req.body : req.rawBody;
    const v = verifyInbound({
      secret: getSecret(),
      timestamp: req.get("X-AA-Timestamp"),
      signature: req.get("X-AA-Signature"),
      rawBody: raw || Buffer.alloc(0),
      nowS: nowS(),
    });
    if (!v.ok) {
      const status = v.code === "inbound_unconfigured" ? 503 : 401;
      return res.status(status).json({ error: { code: v.code, message: "Inbound request rejected." } });
    }
    let payload;
    try {
      payload = JSON.parse(Buffer.from(raw).toString("utf8"));
    } catch {
      return res.status(400).json({ error: { code: "invalid_json", message: "Body must be JSON." } });
    }
    try {
      const { event, profile, duplicate, pending, category, auth_ok } = await storeInbound({ db, mailDb, payload, reader });
      // A retried delivery of a mail already stored: 200 so the worker stops retrying, and no second push.
      // forward_to: the user's own verified address; the worker forwards the original mail there
      const forwardTo = await forwardTarget({ db, userId: profile && profile.user_id, category, authOk: auth_ok, mailDomain: mailDomain(), enabled: forwardOn });
      const fwd = forwardTo ? { forward_to: forwardTo } : {};
      if (duplicate) return res.status(200).json({ ok: true, duplicate: true, ...fwd });
      res.status(200).json({ ok: true, ...fwd });
      // After the response. With the AI reader: read the mail, label it, and announce only a confirmed interview / test /
      // offer / request (the rest is in the daily summary).
      if (reader) {
        if (!pending) return;
        const p = settleMail({ mailDb, event, mail: pending, reader })
          .then((saved) => announceMail({ ...deps, db, mailDb, event: saved, prefs: profile.alert_prefs, sendPush }))
          .catch((e) => console.warn("[autoapply/inbox] mail reader (will retry):", (e && e.message) || String(e)));
        if (deps.onAfter) deps.onAfter(p);
      } else if (profile && INSTANT_KINDS.includes(event.kind)) {
        // no reader: the strict rules (keyword + a link, invite or explicit ask) confirmed it
        const p = announceMail({ ...deps, db, mailDb, event, prefs: profile.alert_prefs, sendPush });
        if (deps.onAfter) deps.onAfter(p);
      }
    } catch (err) {
      if (!res.headersSent) sendError(res, err, "inbound");
    }
  };
}

export function runAutoApplyRefunds(deps = {}) {
  return processRefunds({ db: deps.db || supabaseAdmin, razorpay: deps.razorpay || realRazorpay, limit: deps.limit });
}

/** Every 15 min: needs-you hygiene for final batches, then at most ONE "a few details needed" push per batch. */
export async function runWalletFundsNotices(deps = {}) {
  const db = deps.db || supabaseAdmin;
  try {
    const send = deps.send || ((a) => sendPushToUser({ ...a, env: deps.env, webpush: deps.webpush }));
    const first = await notifyWaitingFunds({ db, send, now: deps.now });
    let reminded = { sent: 0 };
    try {
      reminded = await remindWaitingFunds({ db, send, now: deps.now });
    } catch (e) {
      console.error("[autoapply/wallet] funds reminder:", (e && e.message) || String(e));
    }
    return { sent: first.sent + reminded.sent, notified: first.sent, reminded: reminded.sent };
  } catch (e) {
    console.error("[autoapply/wallet] funds notice:", (e && e.message) || String(e));
    return { sent: 0 };
  }
}

export async function runNeedsYouJobs(deps = {}) {
  const db = deps.db || supabaseAdmin;
  const now = deps.now || new Date();
  const out = {};
  try {
    // jobs waiting on the user are not retried: close them (not charged) so the batch moves on
    out.closed = await closeWaitingTasks({ db, now });
  } catch (e) {
    console.error("[autoapply/needs-you] close:", (e && e.message) || String(e));
  }
  try {
    // "did it go through?" is never asked: settled from the user's inbox, else not charged and not retried
    out.verified = await autoResolveVerify({ db, mailDb: deps.mailDb || (deps.db ? deps.db : realMailDb), now });
  } catch (e) {
    console.error("[autoapply/needs-you] verify:", (e && e.message) || String(e));
  }
  try {
    out.expired = await expireFinalBatchNeedsYou({ db, now });
  } catch (e) {
    console.error("[autoapply/needs-you] hygiene:", (e && e.message) || String(e));
  }
  try {
    const send = deps.send || ((a) => sendPushToUser({ ...a, env: deps.env, webpush: deps.webpush }));
    out.notified = await notifyReadyNeedsYou({ db, send, now });
    out.purged_once = await purgeOnceAnswers({ db, now });
  } catch (e) {
    console.error("[autoapply/needs-you] notify:", (e && e.message) || String(e));
  }
  return out;
}

/** Hourly: pending_payment orders older than 24 h -> 'cancelled' (lib/autoapply/orders.js expirePendingOrders). */
export function runExpirePendingOrders(deps = {}) {
  return expirePendingOrders({ db: deps.db || supabaseAdmin, now: deps.now });
}

/** Daily: delete expired mail from the mail db. */
export function runMailCleanup(deps = {}) {
  return cleanupExpiredMail({ mailDb: deps.mailDb || realMailDb, now: deps.now });
}

/** Every 5 min: push reminders 24 h and 1 h before each interview (idempotent, see lib/autoapply/reminders.js). */
export function runInterviewReminders(deps = {}) {
  return sendInterviewReminders({ db: deps.db || supabaseAdmin, mailDb: deps.mailDb || realMailDb, now: deps.now, send: deps.send, env: deps.env, webpush: deps.webpush });
}

/** Daily ~7 PM IST: one short alert email per user with new important mail. */
export function runDailyMailAlerts(deps = {}) {
  const db = deps.db || supabaseAdmin;
  return sendDailyAlerts({
    db,
    mailDb: deps.mailDb || realMailDb,
    resend: deps.resend || realResend,
    getAuthEmail: deps.getAuthEmail || authEmailOf,
    baseUrl: deps.baseUrl,
    now: deps.now,
    maxSends: deps.maxSends,
  });
}
