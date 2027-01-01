import "dotenv/config";
import { COUPON_MESSAGES, CouponError, normCouponCode, redeemCoupon, releaseCoupon } from "./lib/coupons.js";
import express from "express";
import compression from "compression";
import helmet from "helmet";
import expressStaticGzip from "express-static-gzip";
import cors from "cors";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cron from "node-cron";

import {
  extractStructuredResume,
  generateTailoredResume,
  redact,
} from "./lib/aiClient.js";
import { compileLatexToPdf } from "./lib/latexCompiler.js";
import { buildFilename } from "./lib/filename.js";
import { requireAuth, optionalAuth } from "./lib/requireAuth.js";
import {
  canAccess,
  reserveUsage,
  refundUsage,
  getRemainingUsage,
  getUserPlan,
  getUserCountry,
  getEntitlementsSummary,
  withPaidPrice,
  invalidateUser,
} from "./lib/entitlements.js";
import { reduceSubscriptionEvent, HANDLED_EVENTS } from "./lib/subscriptionEvents.js";
import {
  CLEAN_ROW,
  checkBeforeReplacing,
  loadSubscription,
  recoverPaidSubscription,
  stopRenewal,
  withUserLock,
} from "./lib/subscriptionSwitch.js";
import { badUpload, errorResponse } from "./lib/httpError.js";
import { detectCountry, currencyForCountry, trustProxyHops, shouldRedetectCountry } from "./lib/geo.js";
import * as resend from "./services/resend.js";
import {
  referralRequestCreated,
  referralAccepted,
  setEmailAssetBase,
} from "./lib/referralEmails.js";
import {
  acceptLimitMessage,
  acceptWindowStart,
  canViewResume,
  evaluateAcceptLimit,
  selectRecipients,
} from "./lib/referralAccess.js";
import { effectivePlanFromRow } from "./lib/entitlements.js";
import {
  getLimit,
  isUnlimited,
  serializeLimit,
  isValidPlan,
  priceInrPaise,
  priceUsdCents,
} from "./config/tiers.js";
import * as razorpay from "./services/razorpay.js";
import {
  assert,
  isNonEmptyString,
  inRange,
  maxLen,
  isPlainObject,
  looksBase64,
  decodedLen,
} from "./lib/validate.js";
import { supabaseAdmin, hasServiceRole } from "./lib/supabaseAdmin.js";
import { classifyRoute, renderIndex, baseUrl, escapeHtml } from "./lib/seoHead.js";
import { cached, invalidate, hasFresh } from "./lib/microCache.js";
import * as pdfPool from "./lib/pdfPool.js";
import { makeSemaphore } from "./lib/semaphore.js";
import {
  createAutoApplyRouter,
  createInboundHandler,
  handleAutoApplyWebhook,
  handleWalletWebhook,
  runAutoApplyRefunds,
  runNeedsYouJobs,
  runWalletFundsNotices,
  runMailReader,
  runExpirePendingOrders,
  runMailCleanup,
  runDailyMailAlerts,
  runInterviewReminders,
} from "./routes/autoapply.js";
import { createOnboardingRouter } from "./routes/onboarding.js";
import { createTitlesRouter } from "./routes/titles.js";
import { createMarketRouter } from "./routes/market.js";
import { jobsEnabled } from "./lib/jobsIndex.js";
import { createJobsSection } from "./routes/jobs.js";
import { createCartRouter } from "./routes/cart.js";
import { createMarketService, fixturesAllowed, marketEnabled } from "./lib/market.js";
import { marketFixtureTables, memoryDb } from "./lib/marketFixtures.js";
import { createLeadsRouter } from "./routes/leads.js";
import { createLeadsService } from "./lib/leads.js";
import { marketHead } from "./lib/marketSeo.js";
import { rolePath } from "./lib/marketMath.js";
import { makeLimiter, tokenOrIpKey, ipKey } from "./lib/rateKeys.js";
import { registerProfileCompanyRoutes, getVerifiedCompany } from "./routes/profileCompany.js";
import { normalizeCompany } from "./lib/companyNormalize.js";
import { createReferralCompanies } from "./lib/referralCompanies.js";
import { createWorkerBroker } from "./routes/workerBroker.js";
import { createAuthEmailRouter } from "./routes/authEmail.js";
import { cleanupOldProofs } from "./lib/autoapply/proofRetention.js";
import { cleanupOldTasks } from "./lib/autoapply/taskRetention.js";
import {
  computePeriodEnd,
  claimPayment,
  releasePayment,
  recordPaymentPeriodEnd,
  claimWebhookEvent,
  releaseWebhookEvent,
} from "./lib/paymentsStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_DIR = path.join(__dirname, "resume-source");

const app = express();

// Plan-gated GETs (catalog lists) return different payloads for the same
// URL depending on the caller's plan, but the browser HTTP cache keys only on
// the URL. With `max-age` a tab that cached the free (locked) view kept
// serving it after an upgrade until it expired. `no-cache` still lets the
// browser keep the body but forces a revalidation each time; Express's
// default ETag turns an unchanged payload into a cheap 304.
const PLAN_GATED_CACHE = "private, no-cache";

// Behind Railway's proxy: trust exactly one hop so req.ip is the real client
// (the right-most X-Forwarded-For entry Railway appended). If you put another
// proxy/CDN (e.g. Cloudflare) in front, set TRUST_PROXY_HOPS=2.
app.set("trust proxy", trustProxyHops());
app.disable("x-powered-by");

// Per-request CSP nonce for the few inline <script>s we emit (theme bootstrap,
// window.__INITIAL_DATA__). Added to the HTML at send time in the SPA handler.
app.use((_req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString("base64");
  next();
});

function originOf(u) {
  try {
    return u ? new URL(u).origin : null;
  } catch {
    return null;
  }
}
const SUPABASE_ORIGIN = originOf(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
const POSTHOG_HOST = originOf(process.env.VITE_POSTHOG_HOST) || "https://us.i.posthog.com";
const POSTHOG_ASSETS = POSTHOG_HOST.replace("//us.i.", "//us-assets.i.").replace("//eu.i.", "//eu-assets.i.");
const CSP_CONNECT = [
  "'self'",
  SUPABASE_ORIGIN,
  SUPABASE_ORIGIN && SUPABASE_ORIGIN.replace(/^https/, "wss"),
  "https://*.supabase.co",
  "wss://*.supabase.co",
  POSTHOG_HOST,
  POSTHOG_ASSETS,
  "https://api.razorpay.com",
  "https://lumberjack.razorpay.com",
  "https://cdn.jsdelivr.net",
].filter(Boolean);

// Security headers. CSP is enforced; set CSP_REPORT_ONLY=true to downgrade it to
// report-only while debugging a blocked resource in production.
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      reportOnly: /^(1|true|yes|on)$/i.test(process.env.CSP_REPORT_ONLY || ""),
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        scriptSrc: [
          "'self'",
          (_req, res) => `'nonce-${res.locals.cspNonce}'`,
          "https://checkout.razorpay.com",
          "https://cdn.jsdelivr.net",
          POSTHOG_HOST,
          POSTHOG_ASSETS,
        ],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdn.jsdelivr.net"],
        fontSrc: ["'self'", "data:", "https://fonts.gstatic.com", "https://cdn.jsdelivr.net"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: CSP_CONNECT,
        frameSrc: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
        workerSrc: ["'self'", "blob:"],
        childSrc: ["'self'", "blob:", "https://api.razorpay.com"],
        mediaSrc: ["'self'", "blob:", "data:"],
        manifestSrc: ["'self'"],
      },
    },
    strictTransportSecurity: { maxAge: 15552000, includeSubDomains: true },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    // Razorpay / OAuth open popups that postMessage back to us.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false,
  }),
);

// gzip every compressible response (JSON API payloads + the SPA HTML). Placed
// before any route or static handler so it wraps them all.
app.use(compression());

// ── CORS lockdown ────────────────────────────────────────────────
// In prod the SPA is same-origin (served from dist/), so this mainly blocks
// other sites' cross-origin XHR. `credentials: false` — we use bearer tokens,
// not cookies.
const CORS_ALLOWLIST = process.env.CORS_ORIGINS?.split(",")
  .map((s) => s.trim())
  .filter(Boolean) ?? ["http://localhost:5173", "http://localhost:3000"];

// Base URL used when building links inside referral notification emails.
const APP_BASE_URL =
  process.env.APP_BASE_URL || CORS_ALLOWLIST[0] || "http://localhost:5173";
setEmailAssetBase(APP_BASE_URL);

app.use(
  cors({
    origin(origin, cb) {
      // No Origin header => same-origin nav, curl, or server-to-server. Allow.
      if (!origin) return cb(null, true);
      return cb(null, CORS_ALLOWLIST.includes(origin));
    },
    credentials: false,
  }),
);

// On-demand Vast worker broker (routes/workerBroker.js, WORKER_CONTRACT.md). Server-to-server: no session auth
// (one-time bootstrap token, then a bearer worker token), its own 16 KB JSON parser and rate limits. Mounted
// before the global parser / generalLimiter; /api/* never reaches the SPA fallback.
app.use("/api/internal/worker", createWorkerBroker());
// Email sign-up confirmations sent through Resend instead of Supabase's rate-limited mailer (routes/authEmail.js).
app.use("/api/auth", createAuthEmailRouter());

// AutoApply inbound mail from the Email Worker (docs/autoapply-contract.md).
// The HMAC covers the exact raw bytes, so this one route gets its own raw
// parser and is registered BEFORE the global JSON parser and generalLimiter
// (the worker is a single client relaying every mail). No auth: HMAC is the check.
const inboundLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many requests." } },
});
app.post(
  "/api/inbound/email",
  inboundLimiter,
  express.raw({ type: () => true, limit: "1mb" }),
  createInboundHandler(),
);

// Capture the raw request bytes on `req.rawBody` (needed by the Razorpay
// webhook for HMAC signature verification) while normal JSON parsing continues
// everywhere. Default body limit is 100kb; only routes that truly need more
// get their own larger parser mounted BEFORE the global one (body-parser skips
// a request that was already parsed).
const rawBodyCapture = (req, _res, buf) => {
  req.rawBody = buf;
};
// /api/hld/judge carries a base64 diagram screenshot (<= ~8MB decoded).
app.use("/api/hld/judge", express.json({ limit: "12mb", verify: rawBodyCapture }));
// /api/run accepts up to 512KB of file content (asserted in the handler) plus
// JSON overhead/escaping, so it needs more than the 100kb default.
app.use("/api/run", express.json({ limit: "600kb", verify: rawBodyCapture }));
// AutoApply profile payloads are capped at 100KB by the router itself; leave
// headroom for the envelope so a max-size profile isn't rejected at the parser.
app.use("/api/autoapply", express.json({ limit: "1mb", verify: rawBodyCapture }));
// /api/events (first-party funnel events, below): small bodies only. sendBeacon may send text/plain.
app.use("/api/events", express.json({ limit: "16kb" }), express.text({ type: "text/plain", limit: "16kb" }));
// an oversized / malformed events body is dropped quietly (analytics must never surface errors)
// eslint-disable-next-line no-unused-vars
app.use("/api/events", (_err, _req, res, _next) => res.status(204).end());
app.use(express.json({ limit: "100kb", verify: rawBodyCapture }));

// ── Rate limiting ────────────────────────────────────────────────
// Limiters mounted before requireAuth (app.use / global) bucket by IP only;
// per-route limiters are mounted AFTER requireAuth and bucket by the verified
// user id - see lib/rateKeys.js (never key on an unverified JWT).
const generalLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: { error: "Too many requests - slow down." },
});
const aiLimiter = makeLimiter({ windowMs: 60 * 1000, max: 20 });
const catalogLimiter = makeLimiter({ windowMs: 60 * 1000, max: 60 });
const referralLimiter = makeLimiter({ windowMs: 60 * 1000, max: 15 });
const runLimiter = makeLimiter({ windowMs: 60 * 1000, max: 15 });
const paymentsLimiter = makeLimiter({ windowMs: 60 * 1000, max: 30 });
const profileWriteLimiter = makeLimiter({ windowMs: 60 * 1000, max: 20 });

// ── First-party funnel events (WS-M0) ────────────────────────────
// POST /api/events  { anon_id, events: [{ event, path, section, props }] } -> 204, always.
// Sent by src/lib/track.js (sendBeacon / keepalive fetch). Stored in public.ui_events
// (sql/48_ui_events.sql, service role only, 90-day retention). No personal data: the
// user id comes ONLY from a verified bearer token (optionalAuth), never from the body.
// Mounted before generalLimiter so analytics never eats a user's API budget; it has
// its own light per-IP limit. Fails quietly (204) when the table is not there yet.
const UI_EVENT_NAMES = new Set([
  "tab_view", "cta_click", "setup_step", "buy_view", "pay_start", "pay_success", "bridge_click", "first_visit_pick",
]);
const UI_SECTIONS = new Set(["home", "prepare", "autoapply", "market", "referrals", "me"]); // keep in step with sql/83
const UI_EVENTS_MAX_BATCH = 20;
const UI_EVENTS_MAX_PROPS = 1024; // bytes of JSON
const eventsLimiter = makeLimiter({ windowMs: 60 * 1000, max: 30, keyGenerator: ipKey });
let uiEventsOffUntil = 0; // set when the table is missing; retry after 10 min

function cleanUiProps(props) {
  if (!props || typeof props !== "object" || Array.isArray(props)) return {};
  const out = {};
  for (const [k, v] of Object.entries(props).slice(0, 20)) {
    if (!/^[a-z][a-z0-9_]{0,39}$/i.test(k)) continue;
    if (typeof v === "string") out[k] = v.slice(0, 120);
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
  }
  return JSON.stringify(out).length <= UI_EVENTS_MAX_PROPS ? out : {};
}

app.post("/api/events", eventsLimiter, optionalAuth, (req, res) => {
  res.status(204).end();
  if (Date.now() < uiEventsOffUntil) return;
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return;
    }
  }
  if (!body || typeof body !== "object" || !Array.isArray(body.events)) return;
  const anon = typeof body.anon_id === "string" && /^[a-z0-9]{8,40}$/.test(body.anon_id) ? body.anon_id : null;
  const userId = (req.user && req.user.id) || null;
  const rows = [];
  for (const e of body.events.slice(0, UI_EVENTS_MAX_BATCH)) {
    if (!e || typeof e !== "object" || !UI_EVENT_NAMES.has(e.event)) continue;
    const p = typeof e.path === "string" && e.path.startsWith("/") ? e.path.slice(0, 200) : null;
    rows.push({
      event: e.event,
      path: p,
      section: UI_SECTIONS.has(e.section) ? e.section : null,
      user_id: userId,
      anon_id: anon,
      props: cleanUiProps(e.props),
    });
  }
  if (!rows.length) return;
  let pending;
  try {
    pending = supabaseAdmin.from("ui_events").insert(rows);
  } catch {
    return; // service client not configured (local dev without secrets)
  }
  pending
    .then(({ error }) => {
      if (!error) return;
      const msg = String(error.message || "") + " " + String(error.code || "");
      if (/relation .* does not exist|Could not find the table|schema cache|PGRST205|42P01/i.test(msg)) {
        uiEventsOffUntil = Date.now() + 10 * 60 * 1000;
      } else {
        console.warn("[events] insert failed", redact(msg));
      }
    })
    .catch(() => {});
});

// Jobs search (routes/jobs.js): off until JOBS_SEARCH_ENABLED=1. Own limits, so typing in it does not use up the general one.
const jobsSection = createJobsSection();
app.use("/api/jobs", jobsSection.router);
app.use("/api", generalLimiter);
// Cheap blanket caps on route families that had none.
app.use("/api/referrals", referralLimiter);
app.use("/api/payments", paymentsLimiter);
app.use("/api/subscriptions", paymentsLimiter);
app.use("/api/profile", profileWriteLimiter);

// Serve the built frontend (Vite `dist/` output) as static files so you only need one server running.
// `index: false` — never auto-serve dist/index.html for "/"; the SEO-aware
// fallback handler below owns "/" (and every other non-asset route) so it can
// inject a route-correct <head>.
// Content-hashed build assets (dist/assets/*) — safe to cache hard + immutable.
// `fallthrough: false` → a missing /assets/* file 404s instead of falling
// through to the SPA HTML handler.
// vite-plugin-compression2 emits .br/.gz siblings at build time; serve them
// directly (no per-request compression CPU).
app.use(
  "/assets",
  expressStaticGzip(path.join(__dirname, "dist", "assets"), {
    enableBrotli: true,
    orderPreference: ["br", "gz"],
    serveStatic: {
      immutable: true,
      maxAge: "1y",
      index: false,
      fallthrough: false,
    },
  }),
);

// The static handler above has `fallthrough: false`, so a request for a
// content-hashed chunk that no longer exists (returning user on a stale
// index.html) is passed on as an error with status 404. Answer it with a clean
// 404 here rather than letting the final error handler map it to a 500. Must be
// a 4-arg (error-handling) middleware — serve-static forwards the miss via
// next(err), which skips ordinary middleware.
app.use("/assets", (err, _req, res, next) => {
  if (err && Number(err.status) === 404) return res.status(404).end();
  next(err);
});

app.use(express.static(path.join(__dirname, "dist"), { index: false }));

// Multer: accept resume PDF in memory
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
  fileFilter: (_, file, cb) => {
    if (file.mimetype === "application/pdf") cb(null, true);
    else cb(badUpload("Only PDF files are allowed."));
  },
});

// ── helpers ─────────────────────────────────────────────────────
// Copy the client-facing paywall fields out of a canAccess() result.
function paywallFields(gate) {
  const out = {};
  if (gate.used != null) out.used = gate.used;
  if (gate.limit != null) out.limit = gate.limit;
  if (gate.resetsAt) out.resetsAt = gate.resetsAt;
  return out;
}

// Turn any thrown error into a safe response. Validation errors (status 400)
// echo their message; everything else is generic + logged server-side (redacted).
function fail(res, err, label, genericMsg) {
  const status = Number(err && err.status) || 500;
  if (status === 400) {
    if (!res.headersSent) res.status(400).json({ error: err.message || "Invalid request." });
    return;
  }
  console.error(`[${label}]`, redact((err && (err.stack || err.message)) || String(err)));
  if (!res.headersSent) res.status(500).json({ error: genericMsg || "Something went wrong." });
}

// PDF parsing (pdf-parse text extraction + pdfjs link-annotation / layout
// probes) is CPU-bound and blocks the event loop for the whole request. It now
// runs on a small worker_threads pool (see ./lib/pdfWorkerEntry.js). These thin
// wrappers keep the original names + signatures so the /api/generate call sites
// are untouched.

// Extract text from an uploaded PDF, enriched with a "DETECTED HYPERLINKS" block
// pulled from link annotations (résumés often render "LinkedIn"/"GitHub" as an
// icon glyph with no extractable text, the real URL living only in the
// annotation). Runs on the pool; a hard failure rejects and the route's
// try/catch handles it.
async function extractPdfText(buffer) {
  return pdfPool.extractText(buffer);
}

// Layout of a COMPILED résumé PDF: page count + how much of page 1 is blank at
// the bottom (0 = content reaches the bottom margin, 0.2 = bottom fifth empty).
// Used to enforce "exactly one, fully-filled page". A layout-probe failure must
// NOT fail the whole generate, so a pool-level reject is caught here and mapped
// to the same {pages:0, bottomGapRatio:0} fallback the old inline code used.
async function pdfLayoutInfo(buffer) {
  try {
    return await pdfPool.layoutInfo(buffer);
  } catch (e) {
    console.warn("[generate] pdfLayoutInfo failed:", redact(e?.message || String(e)));
    return { pages: 0, bottomGapRatio: 0 };
  }
}

// Guarantee a sane "before optimization" scorecard: each metric strictly below
// its "after" counterpart, never zero, and at least 45. A plausible real
// estimate (from the best-effort pre-scoring call) is used when it already fits
// that band; otherwise we derive one from the "after" score.
function deriveBeforeMetrics(after, rawHint) {
  const KEYS = [
    "keywordMatchPercent",
    "atsPassChancePercent",
    "humanScreenChancePercent",
  ];
  const DEFAULT_GAP = {
    keywordMatchPercent: 22,
    atsPassChancePercent: 18,
    humanScreenChancePercent: 27,
  };
  const out = {};
  for (const k of KEYS) {
    let a = Math.round(Number(after?.[k]));
    if (!Number.isFinite(a)) a = 80;
    a = Math.max(50, Math.min(100, a));
    const ceil = Math.max(46, a - 3); // strictly below "after"
    const hint = Math.round(Number(rawHint?.[k]));
    let b =
      Number.isFinite(hint) && hint >= 45 && hint < a
        ? hint
        : a - DEFAULT_GAP[k];
    b = Math.max(45, Math.min(ceil, b));
    if (b >= a) b = Math.max(41, a - 2);
    out[k] = b;
  }
  return out;
}

// Placeholder strings that live in resume-source/resume.tex (the FORMAT skeleton).
// None of these may ever appear in generated output. "debopriyo"/"debnath" are
// kept as belt-and-braces in case an old skeleton is ever deployed.
const IDENTITY_LEAK_MARKERS = [
  "candidate full name",
  "candidate.email@example.com",
  "candidate-handle",
  "000-000-0000",
  "company name",
  "university name",
  "project name",
  "placeholder skill",
  "placeholder achievement",
  "placeholder project",
  "debopriyo",
  "debnath",
];

// Throws (500 via the route's catch) if the tailored .tex still contains skeleton
// placeholder data, or if the extracted candidate's name is nowhere in it.
function assertNoIdentityLeak(tex, candidateName) {
  const hay = String(tex || "").toLowerCase();

  const leaked = IDENTITY_LEAK_MARKERS.filter((m) => hay.includes(m));
  if (leaked.length) {
    const err = new Error(
      `Generated résumé still contains skeleton/placeholder data: ${leaked.join(", ")}`,
    );
    err.code = "IDENTITY_LEAK";
    throw err;
  }

  // The candidate's own name (or at least its first token) should be present.
  const first = String(candidateName || "")
    .trim()
    .split(/\s+/)[0]
    ?.toLowerCase()
    .replace(/[{}\\~^]/g, "");
  if (first && first.length > 1 && !hay.includes(first)) {
    const err = new Error(
      "Generated résumé does not contain the extracted candidate's name.",
    );
    err.code = "IDENTITY_LEAK";
    throw err;
  }
}

// Helper: pick API key from env based on provider
function resolveApiKey(provider) {
  const envMap = {
    anthropic: process.env.ANTHROPIC_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    gemini: process.env.GEMINI_API_KEY,
  };
  const key = envMap[provider];
  if (!key) throw new Error(`No API key configured for provider "${provider}".`);
  return key;
}

// ── Health check (no auth, no secrets) ──────────────────────────
app.get("/api/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  const sha = process.env.RAILWAY_GIT_COMMIT_SHA || "";
  res.json({ ok: true, commitSha: /^[a-f0-9]{40}$/.test(sha) ? sha : null });
});

// ── Entitlements ───────────────────────────────────────────────
app.get("/api/entitlements/me", requireAuth, async (req, res) => {
  try {
    const summary = await getEntitlementsSummary(req.user.id);
    res.json(await withPaidPrice(summary, req.user.id, razorpay.planPrice));
  } catch (err) {
    fail(res, err, "entitlements/me", "Failed to load entitlements.");
  }
});

// POST /api/profile/detect-country — best-effort country fill-in, fired on
// each login/mount from AuthContext.jsx. Sets profiles.country + country_source
// ('header' = trusted CDN header, 'ip' = geoip guess, 'user' = chosen by the
// user). Only a 'user' value is sticky; 'ip'/legacy values are re-detected so a
// wrong first guess (e.g. proxy IP) heals itself.
app.post("/api/profile/detect-country", requireAuth, async (req, res) => {
  try {
    const { data: existing } = await supabaseAdmin
      .from("profiles")
      .select("country, country_source")
      .eq("id", req.user.id)
      .maybeSingle();
    // A user-set country is never overridden; an IP-detected one is re-checked
    // on every login (a trusted CDN header beats an earlier geoip guess).
    if (existing?.country && !shouldRedetectCountry(existing)) {
      return res.json({ country: existing.country, updated: false });
    }

    const { country: detected, source } = await detectCountry(req);
    if (!detected) return res.json({ country: existing?.country || null, updated: false });
    if (existing?.country === detected && existing.country_source === source) {
      return res.json({ country: detected, updated: false });
    }

    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ country: detected, country_source: source })
      .eq("id", req.user.id);
    if (error) throw error;
    invalidateUser(req.user.id); // currency is part of the cached entitlements summary
    res.json({ country: detected, updated: existing?.country !== detected });
  } catch (err) {
    fail(res, err, "profile/detect-country", "Failed to detect country.");
  }
});

// GET /api/geo -> { country, currency } for logged-out visitors (and a cheap
// pre-auth hint on the pricing page). Not stored; never cached by a shared cache.
app.get("/api/geo", catalogLimiter, async (req, res) => {
  try {
    const { country } = await detectCountry(req);
    res.set("Cache-Control", "private, no-store");
    res.json({ country: country || null, currency: currencyForCountry(country) });
  } catch (err) {
    fail(res, err, "geo", "Failed to detect region.");
  }
});

// Company ownership + work-email verification (routes/profileCompany.js).
registerProfileCompanyRoutes(app, { fail });

// ── Resume optimizer ──────────────────────────────────────────
// Bounds how many /api/generate bodies run the heavy pipeline (2 LLM stages +
// LaTeX compile + worker-pool PDF parse, each holding a multi-MB PDF buffer) at
// once. Requests beyond the cap queue on the semaphore; a deep backlog 503s.
const genGate = makeSemaphore(4);

app.post(
  "/api/generate",
  requireAuth,
  aiLimiter,
  upload.single("resume"),
  async (req, res) => {
    try {
      const { jd, provider = "gemini", name, companyName } = req.body;

      assert(
        isNonEmptyString(jd) && inRange(jd, 1, 20000),
        "Paste a job description (1–20000 characters).",
      );
      assert(
        ["gemini", "anthropic", "openai"].includes(provider),
        "Unknown provider.",
      );
      if (name != null) assert(maxLen(String(name), 200), "name is too long.");
      if (companyName != null)
        assert(maxLen(String(companyName), 200), "companyName is too long.");
      assert(req.file, "Upload a resume PDF to continue.");
      assert(
        req.file.size >= 100,
        "That PDF looks empty. Upload a valid resume PDF.",
      );
      // multer's mimetype filter trusts a client-set header — verify the actual
      // bytes. A real PDF starts with "%PDF-" (25 50 44 46 2D).
      assert(
        Buffer.isBuffer(req.file.buffer) &&
          req.file.buffer.length >= 5 &&
          req.file.buffer.subarray(0, 5).toString("latin1") === "%PDF-",
        "That file is not a valid PDF.",
      );

      // ── Entitlement gate ──
      const gate = await canAccess(req.user.id, "resume_optimizer");
      if (!gate.allowed) {
        return res.status(402).json({
          error: "usage_limit",
          feature: "resume_optimizer",
          ...paywallFields(gate),
        });
      }

      // ── Concurrency cap ──
      // Shed load early: if the semaphore queue is already deep, fast-fail
      // rather than pile on another queued request holding a PDF buffer.
      if (genGate.pending > 12) {
        return res.status(503).json({ error: "busy" });
      }
      // A client that disconnects while queued must not later take a permit.
      const genAbort = new AbortController();
      const onGenClose = () => {
        if (!res.writableEnded) genAbort.abort();
      };
      res.on("close", onGenClose);
      try {
        await genGate.acquire({ signal: genAbort.signal });
      } catch {
        res.off("close", onGenClose);
        return; // client went away while queued
      }
      let reservation = null;
      let genSucceeded = false;
      try {
      // Atomic quota reservation (sql/32). Refunded in finally unless the
      // resume was produced.
      const reserved = await reserveUsage(req.user.id, "resume_optimizer");
      if (!reserved.allowed) {
        return res.status(402).json({
          error: "usage_limit",
          feature: "resume_optimizer",
          ...paywallFields(reserved),
        });
      }
      reservation = reserved.reservation;
      if (genAbort.signal.aborted) return;

      let apiKey;
      try {
        apiKey = resolveApiKey(provider);
      } catch (e) {
        console.error("[generate]", redact(e.message));
        return res.status(500).json({ error: "AI service is not configured." });
      }

      const formName = (name && name.trim()) || "";
      const formCompany = (companyName && companyName.trim()) || "";

      // 1. Extract text from the uploaded résumé.
      let uploadedResumeText = "";
      try {
        uploadedResumeText = await extractPdfText(req.file.buffer);
      } catch (e) {
        console.warn("[generate] Failed to parse uploaded PDF:", redact(e.message));
      }
      if (!uploadedResumeText) {
        return res.status(422).json({
          error:
            "Could not read text from that PDF. If it's a scanned image, upload a text-based PDF.",
        });
      }

      // 2. Read resume.tex / resume.cls — used ONLY as a LaTeX format skeleton.
      const [currentTex, currentCls] = await Promise.all([
        readFile(path.join(SOURCE_DIR, "resume.tex"), "utf-8"),
        readFile(path.join(SOURCE_DIR, "resume.cls"), "utf-8"),
      ]);

      // 3. BEFORE metrics — best-effort raw hint; sanitised against "after" later.
      let beforeHint = null;
      if (process.env.GEMINI_API_KEY) {
        try {
          const beforePrompt = `You are a strict ATS scoring system. Score this resume against the job description.
Resume:
---
${uploadedResumeText.slice(0, 3000)}
---
Job Description:
---
${jd.slice(0, 2000)}
---
Output ONLY this JSON (no markdown, use \\n for newlines inside string values):
{"keywordMatchPercent":<0-100>,"atsPassChancePercent":<0-100>,"humanScreenChancePercent":<0-100>,"matchedKeywords":[],"missingRequiredKeywords":[]}`;
          const raw = await callGemini(beforePrompt);
          const jsonStr = extractJson(raw);
          if (jsonStr) {
            try {
              beforeHint = JSON.parse(jsonStr);
            } catch {
              try {
                beforeHint = JSON.parse(sanitizeJsonString(jsonStr));
              } catch {
                /* ignore */
              }
            }
          }
        } catch {
          /* before metrics is best-effort */
        }
      }

      // 4. Stage 1: raw résumé text → strict structured JSON.
      //    A failed or too-sparse extraction MUST be a clear user-facing error —
      //    never fall through to Stage 2, which would return the skeleton's
      //    placeholder identity as if it were the candidate's résumé.
      let structured;
      try {
        structured = await extractStructuredResume({
          resumeText: uploadedResumeText,
          apiKey,
          provider,
        });
      } catch (e) {
        console.warn(
          "[generate] extraction failed/incomplete:",
          redact(e?.message || String(e)),
        );
        return res.status(422).json({
          error:
            "We couldn't read enough detail from your resume. Please try again, or upload a text-based PDF (not a scanned image).",
        });
      }

      // 5. Stage 2: tailor to the JD.
      let { metrics, tex, cls } = await generateTailoredResume({
        jd,
        structuredResume: structured,
        currentTex,
        currentCls,
        apiKey,
        provider,
      });

      // 5b. Name-leak guard (cheap sanity net). The tailored .tex must carry the
      //     candidate's real identity — not the skeleton's placeholder strings,
      //     and not any stray hard-coded name. If it doesn't, refuse to return it
      //     rather than ship someone else's / placeholder data.
      assertNoIdentityLeak(tex, structured.name);

      // 6. Compile to PDF, then enforce "exactly ONE, fully-filled page".
      //    One corrective regeneration if the first attempt either overflows
      //    (>1 page) or leaves a large blank band at the bottom (underfilled).
      const UNDERFILL_GAP = 0.14; // >14% of page height blank at the bottom
      let pdfBuffer = await compileLatexToPdf({ tex, cls });
      let layout = await pdfLayoutInfo(pdfBuffer);

      const overflow = layout.pages > 1;
      const underfilled = layout.pages === 1 && layout.bottomGapRatio > UNDERFILL_GAP;
      if (overflow || underfilled) {
        const note = overflow
          ? `The previous .tex compiled to ${layout.pages} pages. It MUST be EXACTLY ONE page. Keep every bullet and every section, but reduce \\vspace values, tighten wording, and shorten the summary until it fits on a single page. Never delete an experience, project, or education entry.`
          : `The previous .tex compiled to a single page but left roughly the bottom ${Math.round(layout.bottomGapRatio * 100)}% of the page blank. Fill the page: expand every experience/project bullet to its fullest truthful STAR form using detail already in CANDIDATE DATA, widen the summary to 3 full sentences, and increase inter-section \\vspace so the content reaches the bottom margin. Do NOT invent facts — expand and space what is truthfully there. Still exactly ONE page.`;
        console.warn(
          `[generate] page-fit retry (${overflow ? "overflow " + layout.pages + "pg" : "underfill gap " + layout.bottomGapRatio.toFixed(2)})`,
        );
        try {
          const retry = await generateTailoredResume({
            jd,
            structuredResume: structured,
            currentTex: tex, // feed the previous version back as the skeleton
            currentCls,
            apiKey,
            provider,
            revisionNote: note,
          });
          assertNoIdentityLeak(retry.tex, structured.name);
          const retryPdf = await compileLatexToPdf({ tex: retry.tex, cls: retry.cls });
          const retryLayout = await pdfLayoutInfo(retryPdf);
          // Accept the retry only if it's a genuine improvement:
          //  - never more pages than before, and
          //  - for underfill, a smaller bottom gap.
          const betterPages = retryLayout.pages && retryLayout.pages <= Math.max(1, layout.pages);
          const betterFill = overflow
            ? retryLayout.pages === 1
            : retryLayout.pages === 1 && retryLayout.bottomGapRatio < layout.bottomGapRatio;
          if (betterPages && betterFill) {
            ({ metrics, tex, cls } = retry);
            pdfBuffer = retryPdf;
            layout = retryLayout;
          }
        } catch (e) {
          console.warn(
            "[generate] page-fit retry failed, keeping first output:",
            redact(e?.message || String(e)),
          );
        }
      }

      // Sanitised before/after scorecard — always populated, before < after,
      // never zero (see item: "before should never be 0").
      const beforeMetrics = deriveBeforeMetrics(metrics, beforeHint);

      // 7. Build the download filename.
      const extractedName = structured?.name?.trim();
      const filename = buildFilename({
        fullName: extractedName || formName || "Candidate",
        company: formCompany || metrics.company,
        roleTitle: metrics.roleTitle,
      });

      // 8. Optional local copy.
      if (process.env.RESUME_SAVE_DIR) {
        try {
          const { mkdir, writeFile } = await import("node:fs/promises");
          await mkdir(process.env.RESUME_SAVE_DIR, { recursive: true });
          await writeFile(
            path.join(process.env.RESUME_SAVE_DIR, filename),
            pdfBuffer,
          );
        } catch (e) {
          console.warn(
            "[generate] RESUME_SAVE_DIR write failed (non-fatal):",
            redact(e.message),
          );
        }
      }

      // Success - the quota unit was reserved up front; keep it.
      genSucceeded = true;

      res.json({
        filename,
        pdfBase64: pdfBuffer.toString("base64"),
        metrics,
        beforeMetrics,
        tex,
        cls,
      });
      } finally {
        // Runs on every exit path from the gated block — success, early
        // return (402/422/…), and thrown errors alike.
        genGate.release();
        res.off("close", onGenClose);
        if (!genSucceeded) await refundUsage(reservation);
      }
    } catch (err) {
      fail(res, err, "generate", "Something went wrong generating your resume.");
    }
  },
);

// ── HLD routes ────────────────────────────────────────────────────
// Key goes in the `x-goog-api-key` header, never the URL.
const GEMINI_ENDPOINT = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

function sanitizeJsonString(raw) {
  return raw
    .replace(/\r\n/g, "\\n")
    .replace(/\r/g, "\\n")
    .replace(/(?<!\\)\n/g, "\\n")
    .replace(/(?<!\\)\t/g, "\\t");
}

function extractJson(raw) {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  return raw.slice(start, end + 1);
}

const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 45_000;

async function geminiFetch(model, payload) {
  const res = await fetch(GEMINI_ENDPOINT(model), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": process.env.GEMINI_API_KEY,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });
  if (!res.ok) {
    // Log the real upstream body server-side (redacted); never echo it to the client.
    const body = await res.text().catch(() => "");
    console.error(`[gemini] upstream ${res.status}: ${redact(body).slice(0, 500)}`);
    const e = new Error("AI service error");
    e.status = 502;
    throw e;
  }
  return res.json();
}

async function callGemini(prompt, model = "gemini-3.1-flash-lite") {
  const data = await geminiFetch(model, {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: 4096 },
  });
  return (
    data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("\n") || ""
  );
}

app.post("/api/hld/generate", requireAuth, aiLimiter, async (req, res) => {
  let reservation = null;
  try {
    const { description } = req.body || {};
    assert(
      isNonEmptyString(description) && inRange(description, 1, 8000),
      "description is required (1–8000 characters).",
    );
    if (!process.env.GEMINI_API_KEY) {
      console.error("[hld/generate] GEMINI_API_KEY not set");
      return res.status(500).json({ error: "AI service is not configured." });
    }

    const gate = await reserveUsage(req.user.id, "hld_practice");
    if (!gate.allowed) {
      return res.status(402).json({
        error: "usage_limit",
        feature: "hld_practice",
        ...paywallFields(gate),
      });
    }
    reservation = gate.reservation;

    const prompt = `You are a senior system design engineer. Given this HLD question/topic:
---
${description}
---
Generate concise Functional Requirements (FR) and Non-Functional Requirements (NFR).

Output ONLY the following JSON (no markdown, no extra text, use \\n for newlines inside string values):
{"fr": "1. ...\\n2. ...\\n3. ...", "nfr": "1. ...\\n2. ...\\n3. ..."}`;
    const raw = await callGemini(prompt);
    const jsonStr = extractJson(raw);
    if (!jsonStr) throw new Error("Could not parse Gemini response");
    let parsed;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      try {
        parsed = JSON.parse(sanitizeJsonString(jsonStr));
      } catch (e2) {
        console.error("[hld/generate] JSON parse failed:", redact(raw.slice(0, 500)));
        const e = new Error("AI service error");
        e.status = 502;
        throw e;
      }
    }
    const { fr, nfr } = parsed;

    reservation = null; // success: keep the reserved unit
    res.json({ fr, nfr });
  } catch (err) {
    await refundUsage(reservation);
    fail(res, err, "hld/generate", "AI service error");
  }
});

app.post("/api/hld/judge", requireAuth, aiLimiter, async (req, res) => {
  let reservation = null;
  try {
    const { image_base64, frNfr, apiEndpoints, title } = req.body || {};

    if (title != null) assert(maxLen(String(title), 300), "title is too long.");
    if (image_base64 != null) {
      assert(
        typeof image_base64 === "string" && looksBase64(image_base64),
        "image_base64 must be a base64 string.",
      );
      assert(
        decodedLen(image_base64) <= 8 * 1024 * 1024,
        "Diagram image is too large (max ~8MB).",
      );
    }
    if (frNfr != null) assert(isPlainObject(frNfr), "frNfr must be an object.");
    if (apiEndpoints != null) {
      assert(Array.isArray(apiEndpoints), "apiEndpoints must be an array.");
      assert(apiEndpoints.length <= 100, "Too many API endpoints.");
    }

    if (!process.env.GEMINI_API_KEY) {
      console.error("[hld/judge] GEMINI_API_KEY not set");
      return res.status(500).json({ error: "AI service is not configured." });
    }

    const gate = await reserveUsage(req.user.id, "hld_practice");
    if (!gate.allowed) {
      return res.status(402).json({
        error: "usage_limit",
        feature: "hld_practice",
        ...paywallFields(gate),
      });
    }
    reservation = gate.reservation;

    const frText = frNfr?.fr
      ? `Functional Requirements:\n${frNfr.fr}\n\nNon-Functional Requirements:\n${frNfr.nfr || "N/A"}`
      : "Not provided";
    const apiText = (apiEndpoints || []).length
      ? apiEndpoints.map((e) => `${e.method} ${e.path}`).join("\n")
      : "Not provided";

    const prompt = `You are an expert system design reviewer. Evaluate this HLD design for "${title || "the given problem"}".

${frText}

API Endpoints:
${apiText}

${image_base64 ? "A diagram screenshot is attached." : "No diagram provided."}

Give a structured evaluation. Output ONLY this JSON (no markdown, use \\n for newlines in string values):
{
  "score": <integer 0-100>,
  "summary": "<1-2 sentence overall assessment>",
  "sections": {
    "scalability": <0-100>,
    "reliability": <0-100>,
    "consistency": <0-100>,
    "api_design": <0-100>,
    "overall_clarity": <0-100>
  },
  "pros": ["<strength 1>", "<strength 2>", "<strength 3>"],
  "cons": ["<improvement 1>", "<improvement 2>", "<improvement 3>"]
}`;

    const parts = [{ text: prompt }];
    if (image_base64) {
      parts.push({ inline_data: { mime_type: "image/png", data: image_base64 } });
    }
    const data = await geminiFetch("gemini-3.1-flash-lite", {
      contents: [{ parts }],
      generationConfig: { maxOutputTokens: 2048 },
    });
    const raw =
      data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("\n") || "";
    const jsonStr = extractJson(raw);
    if (!jsonStr) throw new Error("Could not parse judge response");
    let result;
    try {
      result = JSON.parse(jsonStr);
    } catch {
      try {
        result = JSON.parse(sanitizeJsonString(jsonStr));
      } catch {
        console.error("[hld/judge] JSON parse failed:", redact(raw.slice(0, 500)));
        const e = new Error("AI service error");
        e.status = 502;
        throw e;
      }
    }
    reservation = null; // success: judge runs now count toward hld_practice
    res.json(result);
  } catch (err) {
    await refundUsage(reservation);
    fail(res, err, "hld/judge", "AI service error");
  }
});

// ── Generic AI explanation (metered: ai_explanation) ─────────────
app.post("/api/ai/explain", requireAuth, aiLimiter, async (req, res) => {
  let reservation = null;
  try {
    const { prompt, code, question } = req.body || {};
    const input = [question, prompt, code].find((v) => isNonEmptyString(v));
    assert(isNonEmptyString(input), "Provide `prompt`, `code`, or `question`.");
    assert(maxLen(input, 8000), "Input is too long (max 8000 characters).");

    if (!process.env.GEMINI_API_KEY) {
      console.error("[ai/explain] GEMINI_API_KEY not set");
      return res.status(500).json({ error: "AI service is not configured." });
    }

    const gate = await reserveUsage(req.user.id, "ai_explanation");
    if (!gate.allowed) {
      return res.status(402).json({
        error: "usage_limit",
        feature: "ai_explanation",
        ...paywallFields(gate),
      });
    }
    reservation = gate.reservation;

    const p = `You are a concise technical tutor helping someone prepare for software-engineering interviews. Explain the following clearly and accurately. Use short paragraphs and a concrete example when it helps.

---
${input}
---`;
    const explanation = await callGemini(p);

    reservation = null; // success: keep the reserved unit
    res.json({ explanation });
  } catch (err) {
    await refundUsage(reservation);
    fail(res, err, "ai/explain", "AI service error");
  }
});

// ── Catalog endpoints (server-enforced entitlements) ─────────────
// Stable cache-key fragment from req.query: keys sorted, `key=value` joined by
// `&`. Array values (repeated params) are comma-joined. Identical query strings
// always produce the same fragment; values are left as-is so case-significant
// filters (e.g. company names) never collide.
function qsKey(req, omit = []) {
  const q = req.query || {};
  return Object.keys(q)
    .filter((k) => !omit.includes(k))
    .sort()
    .map((k) => {
      const v = q[k];
      return `${k}=${Array.isArray(v) ? v.join(",") : v ?? ""}`;
    })
    .join("&");
}

function csvParam(v) {
  return String(v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeDsa(rows) {
  return (rows || []).map((p) => {
    let company = p.company;
    if (typeof company === "string") {
      try {
        company = JSON.parse(company);
      } catch {
        company = company ? [company] : [];
      }
    }
    if (!Array.isArray(company)) company = company ? [String(company)] : [];
    let difficulty = p.difficulty;
    if (difficulty) {
      difficulty =
        difficulty.charAt(0).toUpperCase() + difficulty.slice(1).toLowerCase();
    }
    return { ...p, company, difficulty };
  });
}

function filterSortDsa(list, { search, companies, difficulties, sort }) {
  let out = list;
  if (search) {
    const q = search.toLowerCase();
    out = out.filter(
      (p) =>
        p.title?.toLowerCase().includes(q) ||
        p.topics?.toLowerCase().includes(q),
    );
  }
  if (difficulties.length)
    out = out.filter((p) => difficulties.includes(p.difficulty));
  if (companies.length)
    out = out.filter((p) => companies.some((c) => (p.company || []).includes(c)));
  if (sort === "difficulty") {
    const d = { Easy: 0, Medium: 1, Hard: 2 };
    out = [...out].sort(
      (a, b) => (d[a.difficulty] ?? 3) - (d[b.difficulty] ?? 3),
    );
  } else if (sort === "alpha") {
    out = [...out].sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  }
  return out;
}

async function fetchAllRows(table, columns, orderCol, ascending) {
  const PAGE = 1000;
  const all = [];
  let from = 0;
  for (;;) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(columns)
      .order(orderCol, { ascending })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data || []) all.push(r); // push, not concat: O(n) not O(n^2)
    if ((data || []).length < PAGE) break;
    from += PAGE;
  }
  return all;
}

// Page through a filtered query that PostgREST would otherwise silently cap at
// 1000 rows. `build` must return a FRESH, deterministically ordered query.
async function fetchAllPaged(build) {
  const PAGE = 1000;
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data || []) all.push(r);
    if ((data || []).length < PAGE) break;
  }
  return all;
}

// The whole DSA catalog, normalised, cached once for all consumers.
function getAllDsaRows() {
  return cached("dsa:all-rows", 600000, async () =>
    normalizeDsa(
      await fetchAllRows(
        "leetcode_company_problems",
        "id, title, difficulty, link, company, topics",
        "id",
        true,
      ),
    ),
  );
}

// Extracted from the /api/catalog/dsa route so the SSR initial-data embed
// (see the catch-all route near renderIndex) can hit the exact same cached()
// key + producer for an anonymous request instead of duplicating the
// Supabase fetch logic. Takes plain values instead of `req` — the route
// handler below just parses req.query/req.user into these before calling it.
async function buildDsaCatalogPayload({ plan, search, companies, difficulties, sort, page }) {
  const limit = getLimit(plan, "dsa_catalog_visible");
  const unlimited = isUnlimited(limit);
  const pageSize = 50;
  const offset = (page - 1) * pageSize;

  // PostgREST search token — mirrors the jobs route's `locCore`: strip the
  // chars significant to the `.or()` grammar / ilike, collapse whitespace,
  // then wildcard the gaps so multi-word searches still match.
  const esc = search
    .replace(/[%_,()*:.]/g, " ")
    .trim()
    .replace(/\s+/g, "*");

  const COMPANY_FREE_VISIBLE = 5;

  // ── Fast path: filters/sort/paginate/count entirely in Postgres ────
  // Only for unlimited plans, no company filter, sort in {id, alpha}. If
  // BOTH difficulty and search are set we can't express them as one
  // `.or()` (a 2nd `.or()` overwrites the 1st) → fall through to Node.
  const fastPath =
    unlimited &&
    companies.length === 0 &&
    (sort === "id" || sort === "alpha") &&
    !(difficulties.length && search);

  if (fastPath) {
    // SQL-side path: filters/sort/paginate/count in Postgres; estimated count -> pageCount approximate.
    let q = supabaseAdmin
      .from("leetcode_company_problems")
      .select("id, title, difficulty, link, company, topics", {
        count: "estimated",
      });
    if (difficulties.length) {
      // stored `difficulty` is upper/mixed case; ilike is case-insensitive.
      q = q.or(difficulties.map((d) => `difficulty.ilike.${d}`).join(","));
    } else if (search) {
      q = q.or(`title.ilike.*${esc}*,topics.ilike.*${esc}*`);
    }
    q =
      sort === "alpha"
        ? q.order("title", { ascending: true })
        : q.order("id", { ascending: true });
    q = q.range(offset, offset + pageSize - 1);
    const { data, count, error } = await q;
    if (error) throw error;
    const items = normalizeDsa(data || []);
    const total = count ?? items.length;
    return {
      items,
      total,
      locked: 0,
      lockedCount: 0,
      companyLock: false,
      limit: serializeLimit(limit),
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      filteredCount: total,
    };
  }

  // ── Cases that still need the whole table in memory ───────────────
  //   - free user filtering by company  → freemium 5-row + count
  //   - unlimited but not the fast path → company filter, difficulty
  //     sort, or a difficulty+search combo we can't push down.
  const needsFullSet =
    (!unlimited && companies.length > 0) || (unlimited && !fastPath);

  if (needsFullSet) {
    // The whole table is the same for every filter combo, so it's cached
    // once (10 min) under its own key instead of being re-paged out of
    // Supabase in 1000-row round trips for each new company/sort/search key.
    const rowsAll = await getAllDsaRows();
    const total = rowsAll.length;

    // Company-filter freemium: filter the FULL set first, then return 5
    // full rows + a COUNT of the rest (no premium row data leaves).
    if (!unlimited && companies.length > 0) {
      const matched = filterSortDsa(rowsAll, {
        search,
        companies,
        difficulties,
        sort,
      });
      const items = matched.slice(0, COMPANY_FREE_VISIBLE);
      const lockedCount = Math.max(0, matched.length - COMPANY_FREE_VISIBLE);
      return {
        items,
        total,
        locked: lockedCount,
        lockedCount, // explicit: render this many placeholder cards
        companyLock: true, // client: per-question lock cards, not a LockedSlice row
        limit: serializeLimit(limit),
        page: 1,
        pageSize,
        pageCount: 1,
        filteredCount: matched.length,
      };
    }

    // Unlimited + (company filter | difficulty sort | difficulty+search):
    // filter/sort/paginate in Node against the full set.
    const filtered = filterSortDsa(rowsAll, {
      search,
      companies,
      difficulties,
      sort,
    });
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    const pageOut = Math.min(page, pageCount);
    const items = filtered.slice(
      (pageOut - 1) * pageSize,
      pageOut * pageSize,
    );
    return {
      items,
      total,
      locked: 0,
      lockedCount: 0,
      companyLock: false,
      limit: serializeLimit(limit),
      page: pageOut,
      pageSize,
      pageCount,
      filteredCount: filtered.length,
    };
  }

  // ── Free, no company filter ──────────────────────────────────────
  // Only the first `cap` rows are ever visible, so fetch just those
  // instead of the whole table.
  const capN = Math.min(limit, 500);
  const [{ data: capRows, error: capErr }, { count: totalCount }] = await Promise.all([
    supabaseAdmin
      .from("leetcode_company_problems")
      .select("id, title, difficulty, link, company, topics")
      .order("id", { ascending: true })
      .range(0, capN - 1),
    supabaseAdmin
      .from("leetcode_company_problems")
      .select("id", { count: "estimated", head: true }),
  ]);
  if (capErr) throw capErr;
  const rowsAll = normalizeDsa(capRows || []);
  const total = totalCount ?? rowsAll.length;

  const filtered = filterSortDsa(rowsAll, {
    search,
    companies,
    difficulties,
    sort,
  });
  const locked = Math.max(0, total - limit);
  return {
    items: filtered, // free: capped preview, no pagination
    total,
    locked,
    lockedCount: locked,
    companyLock: false,
    limit: serializeLimit(limit),
    page: 1,
    pageSize,
    pageCount: 1,
    filteredCount: filtered.length,
  };
}

// GET /api/catalog/dsa?search=&company=&difficulty=&sort=&page=
// Free cap is on the CATALOG (first N rows by id asc), applied BEFORE the
// caller's filter/sort — so a free user can never page or filter their way to
// row N+1. pro/max (Infinity) get the full filtered + paged set.
app.get("/api/catalog/dsa", catalogLimiter, optionalAuth, async (req, res) => {
  try {
    // Plan resolves outside the cache; it varies the cache key.
    const plan = req.user ? await getUserPlan(req.user.id) : "free";
    const key = `dsa:${plan}:${qsKey(req)}`;
    const wasHit = hasFresh(key);
    const payload = await cached(key, 120000, () =>
      buildDsaCatalogPayload({
        plan,
        search: String(req.query.search || "").slice(0, 200),
        companies: csvParam(req.query.company),
        // whitelist: only easy|medium|hard ever reaches the PostgREST .or() filter
        difficulties: csvParam(req.query.difficulty)
          .map((d) => d.toLowerCase())
          .filter((d) => ["easy", "medium", "hard"].includes(d))
          .map((d) => d.charAt(0).toUpperCase() + d.slice(1)),
        sort: ["alpha", "difficulty", "id"].includes(String(req.query.sort))
          ? String(req.query.sort)
          : "id",
        page: Math.max(1, parseInt(req.query.page, 10) || 1),
      }),
    );

    res.set("Cache-Control", PLAN_GATED_CACHE);
    res.set("X-Cache", wasHit ? "HIT" : "MISS");
    res.json(payload);
  } catch (err) {
    fail(res, err, "catalog/dsa", "Failed to load catalog.");
  }
});

// GET /api/catalog/lld?search=&company=&page=
// Extracted from the /api/catalog/lld route — same reasoning as
// buildDsaCatalogPayload above (reused by the SSR initial-data embed).
async function buildLldCatalogPayload({ plan, search, companies, page }) {
  const limit = getLimit(plan, "lld_catalog_visible");
  const unlimited = isUnlimited(limit);
  const pageSize = 12;
  const offset = (page - 1) * pageSize;

  // Same PostgREST search token sanitizer as /api/catalog/dsa.
  const esc = search
    .replace(/[%_,()*:.]/g, " ")
    .trim()
    .replace(/\s+/g, "*");

  // Apply the shared search + company array filters to a query builder.
  // `companies` is a real text[] column → `.contains` (@>) for one value,
  // `.overlaps` (&&) for any-of, matching the old `.some()` semantics.
  const applyFilters = (q) => {
    if (search) q = q.or(`title.ilike.*${esc}*,requirements.ilike.*${esc}*`);
    if (companies.length === 1) q = q.contains("companies", [companies[0]]);
    else if (companies.length > 1) q = q.overlaps("companies", companies);
    return q;
  };

  if (unlimited) {
    // Full SQL-side path: filter / sort / paginate / count in Postgres;
    // estimated count -> pageCount approximate.
    let q = supabaseAdmin
      .from("lld_problems")
      .select("id, slug, title, requirements, companies, created_at", {
        count: "estimated",
      })
      .order("created_at", { ascending: false });
    q = applyFilters(q).range(offset, offset + pageSize - 1);
    const { data, count, error } = await q;
    if (error) throw error;
    const items = data || [];
    const total = count ?? items.length;
    return {
      items,
      total,
      locked: 0,
      limit: serializeLimit(limit),
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      filteredCount: total,
    };
  }

  // ── Free: old semantics = first `cap` rows by created_at desc, THEN
  // filtered. `cap` is tiny (e.g. 3) so filter those in Node. ──
  const cap = Math.max(0, limit);
  let capRows = [];
  if (cap > 0) {
    const { data, error } = await supabaseAdmin
      .from("lld_problems")
      .select("id, slug, title, requirements, companies, created_at")
      .order("created_at", { ascending: false })
      .range(0, cap - 1);
    if (error) throw error;
    capRows = data || [];
  }
  const { count: totalCount } = await supabaseAdmin
    .from("lld_problems")
    .select("id", { count: "estimated", head: true });
  const total = totalCount ?? capRows.length;

  const s = search.toLowerCase();
  const filtered = capRows.filter((p) => {
    if (
      search &&
      !(p.title || "").toLowerCase().includes(s) &&
      !(p.requirements || "").toLowerCase().includes(s)
    )
      return false;
    if (
      companies.length &&
      !companies.some((c) => (p.companies || []).includes(c))
    )
      return false;
    return true;
  });

  const locked = Math.max(0, total - cap);
  return {
    items: filtered,
    total,
    locked,
    limit: serializeLimit(limit),
    page: 1,
    pageSize,
    pageCount: 1,
    filteredCount: filtered.length,
  };
}

// GET /api/catalog/lld?search=&company=&page=
app.get("/api/catalog/lld", catalogLimiter, optionalAuth, async (req, res) => {
  try {
    const plan = req.user ? await getUserPlan(req.user.id) : "free";
    const key = `lld:${plan}:${qsKey(req)}`;
    const wasHit = hasFresh(key);
    const payload = await cached(key, 120000, () =>
      buildLldCatalogPayload({
        plan,
        search: String(req.query.search || "").slice(0, 200),
        companies: csvParam(req.query.company),
        page: Math.max(1, parseInt(req.query.page, 10) || 1),
      }),
    );

    res.set("Cache-Control", PLAN_GATED_CACHE);
    res.set("X-Cache", wasHit ? "HIT" : "MISS");
    res.json(payload);
  } catch (err) {
    fail(res, err, "catalog/lld", "Failed to load catalog.");
  }
});

// GET /api/catalog/lld/:slug  → full problem row, gated by lld_catalog_visible.
// Parallel to /api/catalog/hld/:id. The client still fetches lld_code_files /
// lld_class_diagrams via its own RLS-scoped queries — only the problem row
// itself goes through here.
app.get("/api/catalog/lld/:slug", catalogLimiter, optionalAuth, async (req, res) => {
  try {
    const plan = req.user ? await getUserPlan(req.user.id) : "free";
    const limit = getLimit(plan, "lld_catalog_visible");
    const unlimited = isUnlimited(limit);
    const slug = String(req.params.slug);

    // Gate first, outside the cache — the 404 + 403 paths are never cached.
    const { data: row, error } = await supabaseAdmin
      .from("lld_problems")
      .select("*")
      .eq("slug", slug)
      .maybeSingle();
    if (error) throw error;
    if (!row) return res.status(404).json({ error: "not_found" });

    if (!unlimited) {
      // Free: allowed set = first N rows by created_at desc (same ordering the
      // /api/catalog/lld list uses).
      const { data: allowed, error: aerr } = await supabaseAdmin
        .from("lld_problems")
        .select("slug")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (aerr) throw aerr;

      const inAllowed = (allowed || []).some((r) => r.slug === slug);
      if (!inAllowed) {
        return res.status(403).json({
          error: "upgrade_required",
          feature: "lld_catalog",
          limit,
        });
      }
    }

    // 200 path only: cache the resolved item per plan + slug.
    const key = `lld-detail:${plan}:${slug}`;
    const wasHit = hasFresh(key);
    const payload = await cached(key, 300000, () => ({ item: row }));
    res.set("Cache-Control", PLAN_GATED_CACHE);
    res.set("X-Cache", wasHit ? "HIT" : "MISS");
    res.json(payload);
  } catch (err) {
    fail(res, err, "catalog/lld/:slug", "Failed to load problem.");
  }
});

// Extracted from the /api/catalog/hld route — same reasoning as
// buildDsaCatalogPayload above (reused by the SSR initial-data embed).
async function buildHldCatalogPayload({ plan }) {
  const access = getLimit(plan, "hld_catalog_access"); // 'list_only' | 'full'

  // Lean column list — only what the two maps below and HLDListPage.jsx
  // actually read (id, title, description, slug, difficulty, companies).
  // `hld_questions` has no title/slug/questionid/company columns, so the
  // display title comes from `question` and the slug is just the id.
  const { data, error } = await supabaseAdmin
    .from("hld_questions")
    .select("id, question, description, difficulty, companies, created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;
  const rows = data || [];

  // The full list is returned to every tier; HLDListPage filters + paginates
  // client-side (12/page) to match the LLD panel's pagination UX.
  if (access === "list_only") {
    const items = rows.map((r) => ({
      id: r.id,
      title: r.question || "(Untitled)",
      companies: r.companies || [],
      difficulty: r.difficulty || null,
      locked: true,
    }));
    return { items, total: rows.length, locked: rows.length, access };
  }

  const items = rows.map((r) => ({
    id: r.id,
    title: r.question || "(Untitled)",
    description: r.description || "",
    companies: r.companies || [],
    slug: String(r.id),
    difficulty: r.difficulty || null,
    locked: false,
  }));
  return { items, total: rows.length, locked: 0, access };
}

// GET /api/catalog/hld
// list_only (free): full list, every item { locked: true }, premium fields stripped.
// full (pro/max): normal rows.
app.get("/api/catalog/hld", catalogLimiter, optionalAuth, async (req, res) => {
  try {
    const plan = req.user ? await getUserPlan(req.user.id) : "free";
    const key = `hld:${plan}:${qsKey(req)}`;
    const wasHit = hasFresh(key);
    const payload = await cached(key, 120000, () => buildHldCatalogPayload({ plan }));

    res.set("Cache-Control", PLAN_GATED_CACHE);
    res.set("X-Cache", wasHit ? "HIT" : "MISS");
    res.json(payload);
  } catch (err) {
    fail(res, err, "catalog/hld", "Failed to load catalog.");
  }
});

// GET /api/catalog/hld/:id  → gated on canAccess('hld_practice')
app.get("/api/catalog/hld/:id", catalogLimiter, optionalAuth, async (req, res) => {
  try {
    const gate = req.user
      ? await canAccess(req.user.id, "hld_practice")
      : { allowed: false, plan: "free", reason: "upgrade_required" };
    if (!gate.allowed) {
      return res.status(403).json({
        error: "upgrade_required",
        feature: "hld_practice",
        ...paywallFields(gate),
      });
    }

    // Gate passed (outside the cache); cache only the successful item fetch,
    // keyed on the plan from the gate result.
    const key = `hld-detail:${gate.plan}:${req.params.id}`;
    const wasHit = hasFresh(key);
    let notFound = false;
    const payload = await cached(key, 300000, async () => {
      const { data, error } = await supabaseAdmin
        .from("hld_questions")
        .select("*")
        .eq("id", req.params.id)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        const e = new Error("not_found");
        e.notFound = true;
        throw e; // 404: not cached (rejection), surfaced below
      }
      return {
        item: {
          ...data,
          title: data.title || data.question || "(Untitled)",
          description: data.description || "",
          companies: data.companies || data.company || [],
          slug: data.slug || data.questionid || String(data.id),
          difficulty: data.difficulty || null,
        },
      };
    }).catch((e) => {
      if (e && e.notFound) {
        notFound = true;
        return null;
      }
      throw e;
    });

    if (notFound) return res.status(404).json({ error: "not_found" });

    res.set("Cache-Control", PLAN_GATED_CACHE);
    res.set("X-Cache", wasHit ? "HIT" : "MISS");
    res.json(payload);
  } catch (err) {
    fail(res, err, "catalog/hld/:id", "Failed to load question.");
  }
});

// GET /api/catalog/interview?subcategory=
// No subcategory → { subcategories: [{category, subcategory}] }.
// With subcategory → first N per subcategory by order_number (free & pro);
// max (Infinity) → all.
app.get(
  "/api/catalog/interview",
  catalogLimiter,
  optionalAuth,
  async (req, res) => {
    try {
      const plan = req.user ? await getUserPlan(req.user.id) : "free";
      const key = `interview:${plan}:${qsKey(req)}`;
      const wasHit = hasFresh(key);
      const payload = await cached(key, 300000, async () => {
        const limit = getLimit(plan, "interview_q_per_subcategory");
        const unlimited = isUnlimited(limit);
        const subcategory = String(req.query.subcategory || "").trim();

        if (!subcategory) {
          const { data, error } = await supabaseAdmin
            .from("interview_questions")
            .select("category, subcategory")
            .order("category")
            .order("subcategory");
          if (error) throw error;
          const seen = new Set();
          const subs = [];
          for (const r of data || []) {
            const k = `${r.category}||${r.subcategory}`;
            if (!seen.has(k)) {
              seen.add(k);
              subs.push(r);
            }
          }
          return { subcategories: subs };
        }

        const { data, error } = await supabaseAdmin
          .from("interview_questions")
          .select("id, question, order_number, answer_status, category, subcategory")
          .eq("subcategory", subcategory)
          .order("order_number")
          .order("id", { ascending: true });
        if (error) throw error;
        const rowsAll = data || [];
        const total = rowsAll.length;

        let items = rowsAll;
        let locked = 0;
        if (!unlimited) {
          items = rowsAll.slice(0, limit);
          locked = Math.max(0, total - items.length);
        }

        return { items, total, locked, limit: serializeLimit(limit) };
      });

      res.set("Cache-Control", PLAN_GATED_CACHE);
      res.set("X-Cache", wasHit ? "HIT" : "MISS");
      res.json(payload);
    } catch (err) {
      fail(res, err, "catalog/interview", "Failed to load questions.");
    }
  },
);

// GET /api/catalog/interview/answer/:id — one question's answer, gated to the
// same free-tier "first N per subcategory" window as the list route above.
// interview_questions RLS only grants SELECT to `authenticated` (the answer
// text is paid content), so a direct Supabase read from the browser returns
// nothing for a logged-out visitor even on one of their free questions — this
// route is the server-authoritative path for both anon and signed-in users.
app.get(
  "/api/catalog/interview/answer/:id",
  catalogLimiter,
  optionalAuth,
  async (req, res) => {
    try {
      const id = String(req.params.id);
      const plan = req.user ? await getUserPlan(req.user.id) : "free";
      const key = `interview-answer:${plan}:${id}`;
      const wasHit = hasFresh(key);
      const payload = await cached(key, 300000, async () => {
        const { data: row, error } = await supabaseAdmin
          .from("interview_questions")
          .select("id, subcategory, order_number, answer, answer_status, chart_config")
          .eq("id", id)
          .maybeSingle();
        if (error) throw error;
        if (!row) return { status: "not_found" };

        const limit = getLimit(plan, "interview_q_per_subcategory");
        if (!isUnlimited(limit)) {
          // Same ordering as the list route's slice(0, limit) — re-derive the
          // allowed id set for this subcategory and confirm `id` is in it.
          const { data: allowed, error: aerr } = await supabaseAdmin
            .from("interview_questions")
            .select("id")
            .eq("subcategory", row.subcategory)
            .order("order_number")
            .order("id", { ascending: true })
            .limit(limit);
          if (aerr) throw aerr;
          const isAllowed = (allowed || []).some((r) => String(r.id) === id);
          if (!isAllowed) return { status: "locked", limit: serializeLimit(limit) };
        }

        return {
          status: "ok",
          answer: row.answer,
          answer_status: row.answer_status,
          chart_config: row.chart_config,
        };
      });

      if (payload.status === "not_found") return res.status(404).json({ error: "not_found" });
      if (payload.status === "locked") {
        return res.status(403).json({ error: "upgrade_required", feature: "interview_q", limit: payload.limit });
      }
      res.set("Cache-Control", PLAN_GATED_CACHE);
      res.set("X-Cache", wasHit ? "HIT" : "MISS");
      res.json({ answer: payload.answer, answer_status: payload.answer_status, chart_config: payload.chart_config });
    } catch (err) {
      fail(res, err, "catalog/interview/answer", "Failed to load answer.");
    }
  },
);

// GET /api/catalog/search?q=&limit=
// Server-side jump-to-problem search for the command palette. The tier cap is
// applied to the CATALOG (first N rows, same ordering as /api/catalog/dsa and
// /api/catalog/lld) BEFORE the text match — so a free user's search can never
// surface a capped-out problem.
app.get("/api/catalog/search", catalogLimiter, optionalAuth, async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 100);
    const limit = Math.min(10, Math.max(1, parseInt(req.query.limit, 10) || 6));
    if (!q) return res.json({ dsa: [], lld: [] });

    const plan = req.user ? await getUserPlan(req.user.id) : "free";
    const key = `search:${plan}:${qsKey(req)}`;
    const wasHit = hasFresh(key);
    const payload = await cached(key, 120000, async () => {
      const dsaLimit = getLimit(plan, "dsa_catalog_visible");
      const lldLimit = getLimit(plan, "lld_catalog_visible");

      // DSA — first N by id asc.
      const dsaAll = normalizeDsa(
        await fetchAllRows(
          "leetcode_company_problems",
          "id, title, difficulty, link",
          "id",
          true,
        ),
      );
      const dsaVisible = isUnlimited(dsaLimit)
        ? dsaAll
        : dsaAll.slice(0, Math.min(dsaLimit, dsaAll.length));
      const dsa = dsaVisible
        .filter((p) => (p.title || "").toLowerCase().includes(q))
        .slice(0, limit)
        .map((p) => ({
          id: p.id,
          title: p.title,
          difficulty: p.difficulty,
          link: p.link,
        }));

      // LLD — first N by created_at desc.
      const { data: lldRows, error } = await supabaseAdmin
        .from("lld_problems")
        .select("id, slug, title, created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      const lldVisible = isUnlimited(lldLimit)
        ? lldRows || []
        : (lldRows || []).slice(0, Math.min(lldLimit, (lldRows || []).length));
      const lld = lldVisible
        .filter((p) => (p.title || "").toLowerCase().includes(q))
        .slice(0, limit)
        .map((p) => ({ id: p.id, title: p.title, slug: p.slug }));

      return { dsa, lld };
    });

    res.set("Cache-Control", PLAN_GATED_CACHE);
    res.set("X-Cache", wasHit ? "HIT" : "MISS");
    res.json(payload);
  } catch (err) {
    fail(res, err, "catalog/search", "Search failed.");
  }
});

// GET /api/catalog/companies → { companies: string[] }
// Distinct company names across the DSA + LLD catalogs, for the filter dropdown.
// Company names are low-sensitivity, so no tier gate — but the read still goes
// through the service role (the base tables are not client-readable).
app.get(
  "/api/catalog/companies",
  catalogLimiter,
  optionalAuth,
  async (_req, res) => {
    try {
      const wasHit = hasFresh("catalog-companies");
      const payload = await cached("catalog-companies", 600000, async () => {
        const [lldRes, dsaRows] = await Promise.all([
          supabaseAdmin.from("lld_problems").select("companies"),
          fetchAllRows("leetcode_company_problems", "id, company", "id", true),
        ]);
        if (lldRes.error) throw lldRes.error;

        const set = new Set();
        for (const r of lldRes.data || []) {
          for (const c of r.companies || []) if (c) set.add(String(c).trim());
        }
        for (const r of normalizeDsa(dsaRows)) {
          for (const c of r.company || []) if (c) set.add(String(c).trim());
        }
        return { companies: [...set].filter(Boolean).sort() };
      });

      res.set(
        "Cache-Control",
        "public, max-age=300, s-maxage=600, stale-while-revalidate=1200",
      );
      res.set("X-Cache", wasHit ? "HIT" : "MISS");
      res.json(payload);
    } catch (err) {
      fail(res, err, "catalog/companies", "Failed to load companies.");
    }
  },
);

// GET /api/stats/overview → pre-aggregated numbers for the Profile "Progress
// Overview". Everything catalog-derived (totals, per-difficulty + per-topic
// counts, company readiness) is computed here with the service-role client so
// no per-row catalog data reaches the browser. The caller's own progress rows
// (solved counts, recent activity) stay on the RLS-scoped client query.
app.get("/api/stats/overview", requireAuth, async (req, res) => {
  try {
    const uid = req.user.id;

    const [norm, lldCount, hldCount, progRows, readinessRes] =
      await Promise.all([
        getAllDsaRows(),
        // Catalog sizes change only on content deploys: cache the head counts
        // alongside the cached DSA rows instead of two COUNTs per request.
        cached("stats:lld-count", 600000, async () => {
          const r = await supabaseAdmin.from("lld_problems").select("*", { count: "exact", head: true });
          if (r.error) throw r.error;
          return { count: r.count || 0 };
        }),
        cached("stats:hld-count", 600000, async () => {
          const r = await supabaseAdmin.from("hld_questions").select("*", { count: "exact", head: true });
          if (r.error) throw r.error;
          return { count: r.count || 0 };
        }),
        fetchAllPaged(() =>
          supabaseAdmin
            .from("user_problem_progress")
            .select("problem_id, status")
            .eq("user_id", uid)
            .eq("problem_type", "dsa")
            .order("problem_id", { ascending: true }),
        ),
        supabaseAdmin.rpc("get_company_readiness", { p_user_id: uid }),
      ]);

    const solved = new Set(
      (progRows || [])
        .filter((r) => r.status === "solved")
        .map((r) => r.problem_id),
    );

    const difficulty = ["Easy", "Medium", "Hard"].map((d) => {
      const inD = norm.filter((p) => p.difficulty === d);
      return {
        d,
        total: inD.length,
        done: inD.filter((p) => solved.has(p.id)).length,
      };
    });

    const topicMap = {};
    for (const p of norm) {
      for (const t of String(p.topics || "").split(",")) {
        const topic = t.trim();
        if (!topic) continue;
        if (!topicMap[topic]) topicMap[topic] = { total: 0, solved: 0 };
        topicMap[topic].total++;
        if (solved.has(p.id)) topicMap[topic].solved++;
      }
    }
    const topics = Object.entries(topicMap).map(([topic, s]) => ({
      topic,
      total: s.total,
      solved: s.solved,
    }));

    res.json({
      totals: {
        dsa: norm.length,
        lld: lldCount.count || 0,
        hld: hldCount.count || 0,
      },
      difficulty,
      topics,
      readiness: readinessRes.error ? [] : readinessRes.data || [],
    });
  } catch (err) {
    fail(res, err, "stats/overview", "Failed to load stats.");
  }
});

// ── Crawler tables (company list for Referrals) ──────────────────
// The crawler writes into a dedicated Postgres schema `crawler` (not `public`); it must be in
// Supabase dashboard -> Settings -> API -> "Exposed schemas".
const JOBS_SCHEMA = process.env.JOBS_SCHEMA || "crawler";
function jobsDb() {
  return JOBS_SCHEMA && JOBS_SCHEMA !== "public"
    ? supabaseAdmin.schema(JOBS_SCHEMA)
    : supabaseAdmin;
}

// ── Feedback (feature request / bug report) ──────────────────────
// Emails the operator directly. Rate-limited; body capped.
const FEEDBACK_TO = process.env.FEEDBACK_TO_EMAIL || "harvardpark239@gmail.com";

app.post("/api/feedback", requireAuth, aiLimiter, async (req, res) => {
  try {
    const { kind, message } = req.body || {};
    const k = kind === "bug" ? "bug" : "feature";
    const body = String(message || "").trim();
    assert(body.length >= 10 && body.length <= 4000, "Message must be 10–4000 characters.");

    if (!resend.isEnabled()) {
      console.warn("[feedback] RESEND not configured — dropping:", k, redact(body.slice(0, 80)));
      return res.status(503).json({ error: "Feedback channel is not configured right now." });
    }

    const reporter = req.user?.email || req.user?.id || "unknown";
    const label = k === "bug" ? "Bug report" : "Feature request";
    const safe = escapeHtml(body).replace(/\n/g, "<br>");
    const r = await resend.sendEmail({
      to: FEEDBACK_TO,
      subject: `[Vloombox ${label}] from ${reporter}`,
      text: `${label}\nFrom: ${reporter}\n\n${body}\n`,
      html:
        `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:14px;line-height:1.6">` +
        `<p><strong>${label}</strong></p>` +
        `<p style="color:#555">From: ${escapeHtml(reporter)}</p>` +
        `<hr style="border:none;border-top:1px solid #ddd">` +
        `<p>${safe}</p></div>`,
      tag: `feedback_${k}`,
    });

    if (r && r.error) {
      return res.status(502).json({ error: "Could not send your message. Please try again later." });
    }
    res.json({ ok: true });
  } catch (err) {
    fail(res, err, "feedback", "Could not send your message.");
  }
});

// ── Referral requests ────────────────────────────────────────────
// profiles / referral_requests / storage bucket 'referral-resumes' all sit
// behind RLS that the browser cannot write to — every mutation and every
// signed URL here goes through the service-role client. See sql/11 + sql/12.

// Escape PostgREST `ilike` wildcards so a company matcher is case-insensitive
// EQUALITY, not a pattern. Without this a request with target_company '%' (or
// '_') would `ilike` every profile and blast the notification to everyone.
function escapeLike(s) {
  return String(s == null ? "" : s).replace(/[\\%_]/g, (m) => `\\${m}`);
}

// Resolve an auth.users row to { id, email, name } via the admin API.
// Never throws; logs redacted and returns null on failure.
const REF_USER_TTL_MS = 5 * 60 * 1000;
const REF_USER_MAX = 500;
/** @type {Map<string, { v: any, exp: number }>} */
const refUserCache = new Map();

async function referralAuthUser(userId) {
  const hit = refUserCache.get(userId);
  if (hit && hit.exp > Date.now()) {
    refUserCache.delete(userId); // LRU touch
    refUserCache.set(userId, hit);
    return hit.v;
  }
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (error || !data?.user) return null;
    const u = data.user;
    const md = u.user_metadata || {};
    const v = {
      id: u.id,
      email: u.email || null,
      name: md.full_name || md.name || null,
    };
    if (refUserCache.size >= REF_USER_MAX) {
      const k = refUserCache.keys().next().value;
      if (k !== undefined) refUserCache.delete(k);
    }
    refUserCache.set(userId, { v, exp: Date.now() + REF_USER_TTL_MS });
    return v;
  } catch (e) {
    console.error(
      "[referrals] getUserById failed:",
      redact((e && e.message) || String(e)),
    );
    return null;
  }
}

// GET /api/profiles/companies?q= → { companies: string[] }
// Distinct non-empty profiles.company, case-insensitive prefix match on q,
// sorted, capped at 20. Powers the signup + post-request autocomplete.
app.get(
  "/api/profiles/companies",
  requireAuth,
  catalogLimiter,
  async (req, res) => {
    try {
      const q = String(req.query.q || "").trim().slice(0, 100);
      const ql = q.toLowerCase();
      // Prefix match in SQL (never a full-table scan), bounded, and cached.
      const companies = await cached(`profiles:companies:${ql}`, 60_000, async () => {
        let qb = supabaseAdmin
          .from("profiles")
          .select("company")
          .not("company", "is", null)
          .order("company", { ascending: true })
          .limit(400);
        if (ql) qb = qb.ilike("company", `${escapeLike(ql)}%`);
        const { data, error } = await qb;
        if (error) throw error;
        const byLower = new Map();
        for (const r of data || []) {
          const c = String(r.company || "").trim();
          if (!c) continue;
          const k = c.toLowerCase();
          if (!byLower.has(k)) byLower.set(k, c);
        }
        return [...byLower.values()].sort((a, b) => a.localeCompare(b)).slice(0, 20);
      });
      res.json({ companies });
    } catch (err) {
      fail(res, err, "profiles/companies", "Failed to load companies.");
    }
  },
);

// Referral company picker: full crawler.company list (~17k) + profiles.company,
// each with how many opted-in Vloombox members there can refer.
const referralCompanies = createReferralCompanies({ supabaseAdmin, jobsDb, cached, invalidate });
// Own bucket: it is typed into (debounced), so the 15/min /api/referrals cap
// would 429 on normal typing — hence it lives outside the /api/referrals prefix.
const referralCompaniesLimiter = makeLimiter({ windowMs: 60 * 1000, max: 120 });

// GET /api/referral-companies?q=
// → { query, key, exact: {key, referrers, verified_referrers} | null,
//     companies: [{ key, name, logo_url, referrers, verified_referrers, source }] }
// `exact` is the referrer count for the typed text itself (free-text entries).
app.get(
  "/api/referral-companies",
  requireAuth,
  referralCompaniesLimiter,
  async (req, res) => {
    try {
      const out = await referralCompanies.searchCompanies(req.query.q);
      res.json(out);
    } catch (err) {
      fail(res, err, "referral-companies", "Failed to load companies.");
    }
  },
);

// POST /api/referrals  (multipart) — create an open referral request.
// fields: target_company (req, 1..200), job_id (opt, ≤200), job_title (opt, ≤300)
// file:   resume  (PDF ≤10MB, %PDF- magic bytes, ≥100 bytes)
app.post(
  "/api/referrals",
  requireAuth,
  referralLimiter,
  upload.single("resume"),
  async (req, res) => {
    let reservation = null;
    let keepReservation = false;
    try {
      const { target_company, job_id, job_title } = req.body || {};

      assert(
        isNonEmptyString(target_company) && maxLen(target_company, 200),
        "target_company is required (1–200 characters).",
      );
      if (job_id != null && String(job_id) !== "") {
        assert(maxLen(String(job_id), 200), "job_id is too long (max 200).");
      }
      if (job_title != null && String(job_title) !== "") {
        assert(
          maxLen(String(job_title), 300),
          "job_title is too long (max 300).",
        );
      }

      assert(req.file, "Upload a resume PDF to continue.");
      assert(
        req.file.size >= 100,
        "That PDF looks empty. Upload a valid resume PDF.",
      );
      assert(
        Buffer.isBuffer(req.file.buffer) &&
          req.file.buffer.length >= 5 &&
          req.file.buffer.subarray(0, 5).toString("latin1") === "%PDF-",
        "That file is not a valid PDF.",
      );

      // 0. Is there anyone on Vloombox who can refer at this company? Matched
      //    on normalizeCompany ("Google LLC" == "google"). A 0 from the 60s
      //    cache is re-checked fresh so a just-joined referrer isn't missed.
      const saveAnyway = ["1", "true", "yes"].includes(
        String((req.body && req.body.save_anyway) || "").toLowerCase(),
      );
      let refs = await referralCompanies.referrersFor(target_company, { excludeUserId: req.user.id });
      if (refs.count === 0) {
        refs = await referralCompanies.referrersFor(target_company, { excludeUserId: req.user.id, fresh: true });
      }
      const noReferrers = refs.count === 0;
      if (noReferrers && !saveAnyway) {
        return res.status(409).json({
          error: "no_referrers",
          code: "no_referrers",
          company: target_company.trim(),
          message: `No one from ${target_company.trim()} on Vloombox can refer yet.`,
        });
      }

      // 1. Quota gate — MUST run before any storage/DB write.
      //    "Save request anyway" (0 referrers) is stored for future joiners and
      //    does NOT consume quota.
      if (!noReferrers) {
        const gate = await reserveUsage(req.user.id, "referral_request");
        if (!gate.allowed) {
          return res.status(402).json({
            error: "usage_limit",
            feature: "referral_request",
            used: gate.used,
            limit: gate.limit,
            resetsAt: gate.resetsAt,
          });
        }
        reservation = gate.reservation;
      }

      // 2. One open request per user (pre-check; the partial unique index is
      //    the real guard — step 4 handles the race). A request past its expiry
      //    is closed first: the daily sweep may not have reached it yet.
      const { error: expErr } = await supabaseAdmin
        .from("referral_requests")
        .update({ status: "expired" })
        .eq("poster_user_id", req.user.id)
        .eq("status", "open")
        .lt("expires_at", new Date().toISOString());
      if (expErr) throw expErr;
      const { data: existing, error: exErr } = await supabaseAdmin
        .from("referral_requests")
        .select("id")
        .eq("poster_user_id", req.user.id)
        .eq("status", "open")
        .limit(1)
        .maybeSingle();
      if (exErr) throw exErr;
      if (existing) {
        return res.status(409).json({ error: "open_request_exists" });
      }

      // 3. Upload the resume (nothing inserted yet).
      const referralId = crypto.randomUUID();
      const storagePath = `${req.user.id}/${referralId}.pdf`;
      const up = await supabaseAdmin.storage
        .from("referral-resumes")
        .upload(storagePath, req.file.buffer, {
          contentType: "application/pdf",
          upsert: false,
        });
      if (up.error) {
        return fail(res, up.error, "referrals/upload", "Failed to store resume.");
      }

      // 4. Insert the row.
      const company = target_company.trim();
      const baseRow = {
        id: referralId,
        poster_user_id: req.user.id,
        target_company: company,
        job_id: job_id ? String(job_id).trim() || null : null,
        job_title: job_title ? String(job_title).trim() || null : null,
        resume_storage_path: storagePath,
        status: "open",
      };
      const insertRow = (r) =>
        supabaseAdmin.from("referral_requests").insert(r).select().single();
      // no_referrer_at_send comes from sql/67; until it is applied PostgREST
      // answers PGRST204/42703 and we insert without it.
      let { data: row, error: insErr } = noReferrers
        ? await insertRow({ ...baseRow, no_referrer_at_send: true })
        : await insertRow(baseRow);
      if (
        insErr && noReferrers &&
        (insErr.code === "PGRST204" || insErr.code === "42703" ||
          /no_referrer_at_send/.test(String(insErr.message || "")))
      ) {
        ({ data: row, error: insErr } = await insertRow(baseRow));
      }

      if (insErr) {
        await supabaseAdmin.storage
          .from("referral-resumes")
          .remove([storagePath])
          .catch(() => {});
        const msg = String(insErr.message || insErr.code || "");
        if (insErr.code === "23505" || /duplicate key|unique/i.test(msg)) {
          return res.status(409).json({ error: "open_request_exists" });
        }
        throw insErr;
      }

      // 5. The quota unit was reserved atomically up front; keep it.
      keepReservation = true;

      // 6. Respond.
      res.status(201).json({
        id: referralId,
        status: "open",
        target_company: row.target_company,
        created_at: row.created_at,
        expires_at: row.expires_at,
        referrers: refs.count,
        no_referrers: noReferrers,
        quota_consumed: !noReferrers,
      });

      // Saved for future joiners only: nobody to notify.
      if (noReferrers) {
        console.log("[referrals] request", referralId, "saved with 0 referrers (no quota)");
        return;
      }

      // 7. After responding: notify co-workers who opted in. Fire-and-forget.
      void (async () => {
        const { data: poster } = await supabaseAdmin
          .from("profiles")
          .select("position, years_of_experience")
          .eq("id", req.user.id)
          .maybeSingle();

        // Everyone at the company (normalized match) who opted in; verified
        // first, capped at 50 recipients.
        const matchRows = [...refs.ids]
          .sort((a, b) => Number(refs.verifiedIds.has(b)) - Number(refs.verifiedIds.has(a)))
          .slice(0, 200)
          .map((id) => ({ id, company_verified: refs.verifiedIds.has(id) }));

        const cands = [];
        for (const r of matchRows) {
          const au = await referralAuthUser(r.id);
          if (au && au.email) cands.push({ email: au.email, verified: !!r.company_verified });
          if (cands.length >= 50) break; // rows are verified-first; 50 is the cap
        }
        const recipients = selectRecipients(cands).map((c) => c.email);
        if (!recipients.length) {
          console.log("[referrals] request", referralId, "-> 0 recipients");
          return;
        }

        const requestUrl = `${APP_BASE_URL}/referrals?open=${referralId}`;
        const tpl = referralRequestCreated({
          jobTitle: row.job_title,
          jobId: row.job_id,
          posterPosition: poster ? poster.position : null,
          posterYoe: poster ? poster.years_of_experience : null,
          requestUrl,
        });
        const summary = await resend.sendMany(
          recipients.map((to) => ({
            to,
            tag: "referral_request_created",
            ...tpl,
          })),
        );
        console.log("[referrals] request", referralId, "fan-out", summary);
      })().catch((e) =>
        console.error(
          "[referrals] fan-out failed",
          redact((e && e.message) || String(e)),
        ),
      );
    } catch (err) {
      fail(res, err, "referrals", "Failed to create referral request.");
    } finally {
      if (reservation && !keepReservation) await refundUsage(reservation);
    }
  },
);

// GET /api/referrals/mine → the caller's own requests + their referral quota.
app.get("/api/referrals/mine", requireAuth, async (req, res) => {
  try {
    const { data: rows, error } = await supabaseAdmin
      .from("referral_requests")
      .select("*")
      .eq("poster_user_id", req.user.id)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const accepterIds = [
      ...new Set(
        (rows || [])
          .filter((r) => r.status === "accepted" && r.accepted_by_user_id)
          .map((r) => r.accepted_by_user_id),
      ),
    ];
    const accepterMap = new Map();
    await Promise.all(
      accepterIds.map(async (id) => accepterMap.set(id, await referralAuthUser(id))),
    );
    const verifiedMap = new Map();
    if (accepterIds.length) {
      const { data: vrows, error: vErr } = await supabaseAdmin
        .from("profiles")
        .select("id, company_verified")
        .in("id", accepterIds);
      if (vErr) throw vErr;
      for (const v of vrows || []) verifiedMap.set(v.id, !!v.company_verified);
    }
    const requests = [];
    for (const r of rows || []) {
      let accepter = null;
      let referrerVerified = false;
      if (r.status === "accepted" && r.accepted_by_user_id) {
        const au = accepterMap.get(r.accepted_by_user_id);
        referrerVerified = !!verifiedMap.get(r.accepted_by_user_id);
        accepter = au ? { name: au.name, email: au.email, verified: referrerVerified } : null;
      }
      requests.push({
        id: r.id,
        target_company: r.target_company,
        job_id: r.job_id,
        job_title: r.job_title,
        status: r.status,
        accepted_at: r.accepted_at,
        created_at: r.created_at,
        expires_at: r.expires_at,
        referrerVerified,
        accepter,
      });
    }

    const usage = await getRemainingUsage(req.user.id, "referral_request");
    res.json({
      requests,
      usage: {
        used: usage.used,
        limit: usage.limit === Infinity ? "unlimited" : usage.limit,
        resetsAt: usage.resetsAt,
      },
    });
  } catch (err) {
    fail(res, err, "referrals/mine", "Failed to load your referral requests.");
  }
});

// GET /api/referrals/open → open requests targeting the caller's own company.
// Verification is optional here (it only adds a badge + a higher accept limit).
// The list carries NO poster name/email/phone and NO resume path or signed
// URL; the resume is served only to the accepter (see /resume).
app.get("/api/referrals/open", requireAuth, async (req, res) => {
  try {
    const mine = await getVerifiedCompany(req.user.id);
    if (!mine.company) return res.json({ requests: [], no_company: true });
    const myCompany = mine.company;

    // Match on normalizeCompany so "Google LLC" requests reach a "Google"
    // profile. The key exists only in JS (dots, accents and "&" fold), so every
    // open request is compared here; there is at most one per user.
    const myKey = normalizeCompany(myCompany);
    if (!myKey) return res.json({ requests: [], company: myCompany, viewerVerified: mine.verified });
    const nowIso = new Date().toISOString();
    const candRows = await fetchAllPaged(() =>
      supabaseAdmin
        .from("referral_requests")
        .select(
          "id, target_company, job_id, job_title, created_at, expires_at, poster_user_id",
        )
        .eq("status", "open")
        .gt("expires_at", nowIso)
        .neq("poster_user_id", req.user.id)
        .order("created_at", { ascending: false })
        .order("id"),
    );
    const rows = candRows
      .filter((r) => normalizeCompany(r.target_company) === myKey)
      .slice(0, 50);

    const posterIds = [...new Set((rows || []).map((r) => r.poster_user_id))];
    const posterMap = new Map();
    if (posterIds.length) {
      const { data: posters, error: psErr } = await supabaseAdmin
        .from("profiles")
        .select("id, position, years_of_experience")
        .in("id", posterIds);
      if (psErr) throw psErr;
      for (const pr of posters || []) posterMap.set(pr.id, pr);
    }

    const requests = (rows || []).map((r) => {
      const pr = posterMap.get(r.poster_user_id) || {};
      return {
        id: r.id,
        target_company: r.target_company,
        job_id: r.job_id,
        job_title: r.job_title,
        created_at: r.created_at,
        expires_at: r.expires_at,
        poster: {
          position: pr.position ?? null,
          years_of_experience: pr.years_of_experience ?? null,
        },
      };
    });
    res.json({ requests, company: myCompany, viewerVerified: mine.verified });
  } catch (err) {
    fail(res, err, "referrals/open", "Failed to load open referral requests.");
  }
});

// POST /api/referrals/:id/accept — atomic conditional claim of an open request
// that targets the caller's company.
app.post(
  "/api/referrals/:id/accept",
  requireAuth,
  async (req, res) => {
    try {
      const mine = await getVerifiedCompany(req.user.id);
      if (!mine.company) return res.status(403).json({ error: "no_company" });
      const myCompany = mine.company;

      // Rolling-24h accept cap (3 unverified / 20 verified), enforced here.
      const { data: recent, error: rcErr } = await supabaseAdmin
        .from("referral_requests")
        .select("accepted_at")
        .eq("accepted_by_user_id", req.user.id)
        .gte("accepted_at", acceptWindowStart())
        .limit(100);
      if (rcErr) throw rcErr;
      const lim = evaluateAcceptLimit({
        verified: mine.verified,
        acceptedAt: (recent || []).map((r) => r.accepted_at),
      });
      if (!lim.allowed) {
        return res.status(429).json({
          error: "accept_limit",
          message: acceptLimitMessage({ limit: lim.limit, verified: mine.verified }),
          limit: lim.limit,
          used: lim.used,
          retryAt: lim.retryAt,
          verified: mine.verified,
        });
      }

      // Atomic claim (sql/51): per-user advisory lock + 24h count + conditional UPDATE in ONE
      // transaction, so parallel accepts cannot overshoot the cap. The pre-check above only
      // supplies the friendly message / retryAt; this RPC is the enforcement.
      // Note: work-email verification is deliberately optional in this feature (it only raises
      // the cap, see lib/referralAccess.js), so no verified-only gate is added here.
      // Company match uses normalizeCompany ("Google LLC" == "Google"); the RPC
      // compares target_company_norm verbatim, so hand it the row's own value
      // once the normalized check here has passed.
      const { data: target, error: tErr } = await supabaseAdmin
        .from("referral_requests")
        .select("target_company, target_company_norm, status, expires_at")
        .eq("id", req.params.id)
        .maybeSingle();
      if (tErr) throw tErr;
      if (!target || target.status !== "open") {
        return res.status(409).json({ error: "already_accepted" });
      }
      if (new Date(target.expires_at).getTime() <= Date.now()) {
        return res.status(409).json({ error: "request_expired", message: "This referral request has expired." });
      }
      if (normalizeCompany(target.target_company) !== normalizeCompany(myCompany)) {
        return res.status(403).json({ error: "company_mismatch" });
      }
      const { data: claimed, error } = await supabaseAdmin.rpc("accept_referral_request", {
        p_id: req.params.id,
        p_user: req.user.id,
        p_company_norm:
          target.target_company_norm || String(target.target_company || "").trim().toLowerCase(),
        p_limit: lim.limit,
      });
      if (error) {
        if (String(error.message || "").includes("accept_limit")) {
          return res.status(429).json({
            error: "accept_limit",
            message: acceptLimitMessage({ limit: lim.limit, verified: mine.verified }),
            limit: lim.limit,
            used: lim.limit,
            retryAt: null,
            verified: mine.verified,
          });
        }
        throw error;
      }
      const data = Array.isArray(claimed) ? claimed[0] : claimed;
      if (!data) return res.status(409).json({ error: "already_accepted" });

      res.json({ id: data.id, status: "accepted", referrerVerified: mine.verified });

      // Notify the poster (fire-and-forget). This email intentionally carries
      // the accepter's email address.
      void (async () => {
        const [poster, accepter] = await Promise.all([
          referralAuthUser(data.poster_user_id),
          referralAuthUser(req.user.id),
        ]);
        if (!poster || !poster.email) {
          console.log(
            "[referrals] accept",
            data.id,
            "-> poster has no email, skip",
          );
          return;
        }
        const tpl = referralAccepted({
          accepterName: (accepter && accepter.name) || req.user.email || null,
          accepterEmail: req.user.email,
          company: data.target_company,
          referrerVerified: mine.verified,
        });
        const r = await resend.sendEmail({
          to: poster.email,
          tag: "referral_accepted",
          ...tpl,
        });
        console.log("[referrals] accept", data.id, "notify poster:", r);
      })().catch((e) =>
        console.error(
          "[referrals] accept notify failed",
          redact((e && e.message) || String(e)),
        ),
      );
    } catch (err) {
      fail(res, err, "referrals/accept", "Failed to accept referral request.");
    }
  },
);

// POST /api/referrals/:id/cancel — poster withdraws their own open request.
// No quota refund.
app.post(
  "/api/referrals/:id/cancel",
  requireAuth,
  async (req, res) => {
    try {
      const { data, error } = await supabaseAdmin
        .from("referral_requests")
        .update({ status: "cancelled" })
        .eq("id", req.params.id)
        .eq("poster_user_id", req.user.id)
        .eq("status", "open")
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return res.status(409).json({ error: "not_open_or_not_owner" });
      }
      res.json({ id: data.id, status: "cancelled" });
    } catch (err) {
      fail(res, err, "referrals/cancel", "Failed to cancel referral request.");
    }
  },
);

// GET /api/referrals/:id/resume → { url } short-lived signed URL (120s).
// Access is re-checked on every call and never cached.
app.get(
  "/api/referrals/:id/resume",
  requireAuth,
  async (req, res) => {
    try {
      const { data: row, error } = await supabaseAdmin
        .from("referral_requests")
        .select("poster_user_id, accepted_by_user_id, status, resume_storage_path")
        .eq("id", req.params.id)
        .maybeSingle();
      if (error) throw error;
      if (!row) return res.status(404).json({ error: "not_found" });

      // Only the requester and the user who accepted this request. Company
      // membership (verified or not) never grants resume access.
      const allowed = canViewResume({
        userId: req.user.id,
        posterUserId: row.poster_user_id,
        acceptedByUserId: row.accepted_by_user_id,
        status: row.status,
      });
      if (!allowed) return res.status(403).json({ error: "forbidden" });

      const { data, error: sErr } = await supabaseAdmin.storage
        .from("referral-resumes")
        .createSignedUrl(row.resume_storage_path, 120);
      if (sErr || !data?.signedUrl) {
        return fail(
          res,
          sErr || new Error("no signed url"),
          "referrals/resume",
          "Failed to prepare the resume link.",
        );
      }
      res.json({ url: data.signedUrl });
    } catch (err) {
      fail(res, err, "referrals/resume", "Failed to load resume.");
    }
  },
);

// ── Code execution proxy ──────────────────────────────────────────
const JUDGE0_BASE = "https://judge0-ce.p.rapidapi.com";
const JUDGE0_LANG_IDS = {
  java: 62,
  python: 71,
  javascript: 63,
  csharp: 51,
  go: 60,
  cpp: 54,
  c: 48,
  rust: 73,
  kotlin: 78,
};
const KNOWN_LANGUAGES = new Set(Object.keys(JUDGE0_LANG_IDS));

// Code execution is expensive and abusable: per-user concurrency of 1 plus a
// global cap, on top of runLimiter.
const runActive = new Set();
const runGate = makeSemaphore(Number(process.env.RUN_MAX_CONCURRENT) || 6);
const RUN_TIMEOUT_MS = Number(process.env.RUN_TIMEOUT_MS) || 30_000;

app.post("/api/run", requireAuth, runLimiter, async (req, res) => {
  if (runActive.has(req.user.id)) {
    return res.status(429).json({ message: "A run is already in progress." });
  }
  if (runGate.pending > 20) return res.status(503).json({ message: "Runner busy, try again." });
  runActive.add(req.user.id);
  let gateHeld = false;
  try {
    await runGate.acquire();
    gateHeld = true;
    const { language = "java", files = [] } = req.body || {};

    assert(
      typeof language === "string" && KNOWN_LANGUAGES.has(language),
      `Unsupported language. Supported: ${[...KNOWN_LANGUAGES].join(", ")}.`,
    );
    assert(
      Array.isArray(files) && files.length >= 1 && files.length <= 50,
      "files must be an array of 1–50 items.",
    );
    let totalBytes = 0;
    for (const f of files) {
      assert(
        isPlainObject(f) &&
          typeof f.name === "string" &&
          typeof f.content === "string",
        "each file needs a string name and string content.",
      );
      assert(maxLen(f.name, 200), "file name is too long.");
      totalBytes += Buffer.byteLength(f.content, "utf8");
    }
    assert(totalBytes <= 512 * 1024, "Total file content exceeds 512KB.");

    // ── Path A: java-runner microservice (Railway) ──
    if (process.env.JAVA_RUNNER_URL) {
      try {
        const runnerRes = await fetch(`${process.env.JAVA_RUNNER_URL}/run`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Runner-Secret": process.env.RUNNER_SHARED_SECRET || "",
          },
          body: JSON.stringify({ files }),
          signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
        });
        const rawText = await runnerRes.text();
        let data = null;
        try {
          data = JSON.parse(rawText);
        } catch {
          /* non-JSON (e.g. a proxy 502 page) */
        }
        if (!data) {
          console.error("[java-runner proxy] non-JSON", runnerRes.status, redact(rawText.slice(0, 200)));
          return res.status(502).json({ message: "Code runner is unavailable. Try again shortly." });
        }
        if (!runnerRes.ok) {
          // Runner-side 401/403 (secret mismatch) or 5xx must NOT surface as 401 to the
          // browser: apiClient treats 401 as session expiry and logs the user out.
          if (runnerRes.status === 401 || runnerRes.status === 403 || runnerRes.status >= 500) {
            console.error("[java-runner proxy] upstream status", runnerRes.status);
            return res.status(502).json({ message: "Code runner is unavailable. Try again shortly." });
          }
          return res.status(runnerRes.status).json(data);
        }
        return res.json(data);
      } catch (err) {
        console.error("[java-runner proxy]", redact(err.message));
        return res.status(500).json({ message: "Code execution failed." });
      }
    }

    // ── Path B: Judge0 CE fallback ──
    if (!process.env.JUDGE0_API_KEY) {
      return res.status(500).json({
        message:
          "Code execution is not configured (set JAVA_RUNNER_URL or JUDGE0_API_KEY).",
      });
    }

    const langId = JUDGE0_LANG_IDS[language];
    const sourceCode = files.map((f) => f.content || "").join("\n\n");

    const submitRes = await fetch(
      `${JUDGE0_BASE}/submissions?base64_encoded=false&wait=true`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-RapidAPI-Key": process.env.JUDGE0_API_KEY,
          "X-RapidAPI-Host": "judge0-ce.p.rapidapi.com",
        },
        body: JSON.stringify({
          language_id: langId,
          source_code: sourceCode,
          stdin: "",
          cpu_time_limit: 10,
          memory_limit: 256000,
        }),
        signal: AbortSignal.timeout(RUN_TIMEOUT_MS),
      },
    );

    if (!submitRes.ok) {
      const errText = await submitRes.text().catch(() => "");
      console.error(
        `[judge0] upstream ${submitRes.status}: ${redact(errText).slice(0, 300)}`,
      );
      return res.status(500).json({ message: "Code execution failed." });
    }

    const result = await submitRes.json();
    const compileError = result.compile_output?.trim() || null;
    const exitCode = result.exit_code ?? (result.status?.id === 3 ? 0 : 1);

    return res.json({
      run: {
        stdout: result.stdout?.trim() || "",
        stderr: result.stderr?.trim() || "",
        code: exitCode,
        output: result.stdout?.trim() || "",
      },
      compile: compileError ? { stdout: "", stderr: compileError } : null,
    });
  } catch (err) {
    if (Number(err && err.status) === 400) {
      return res.status(400).json({ message: err.message });
    }
    console.error("[run]", redact((err && err.message) || String(err)));
    if (!res.headersSent)
      res.status(500).json({ message: "Code execution failed." });
  } finally {
    runActive.delete(req.user.id);
    if (gateHeld) runGate.release();
  }
});

// ── Billing / payments (Razorpay) ───────────────────────────────────
// Provider logic: ./services/razorpay.js. Pro / Max are sold ONLY as recurring
// Razorpay Subscriptions (/api/subscriptions/*, webhook below). One-time Orders
// remain for AutoApply packs / wallet only (routes/autoapply.js). Legacy
// one-time term users keep their paid term; when it lapses they are Free.
// DORMANT until RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are set.
const checkoutLimiter = makeLimiter({ windowMs: 60 * 1000, max: 12 });
// Coupon checks are per IP too (the user-keyed checkout limiter alone lets one person guess codes from many
// throwaway accounts): 20 coupon attempts per 15 min per IP across plan + AutoApply.
const couponIpLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: ipKey,
  message: { error: "coupon_rate_limited", message: "Too many coupon attempts - try again later." },
});
const couponIpGate = (req, res, next) => (req.body && req.body.coupon_code ? couponIpLimiter(req, res, next) : next());

const PAID_PLANS = ["pro", "max"];
const PERIODS = ["monthly", "yearly"];
const TERM_DAYS = { monthly: 30, yearly: 365 };

// Amount to compare a paid order against: the amount recorded at ORDER time (notes.amount_paise),
// so a price/currency-table change between order and verify neither rejects a legit payment nor
// accepts a stale one. Orders created before the note existed fall back to the current price.
function recordedAmountFor(order, plan, billingPeriod) {
  const rec = Number(order && order.notes && order.notes.amount_paise);
  if (Number.isInteger(rec) && rec >= 100) return rec;
  return expectedAmountFor(order && order.currency, plan, billingPeriod);
}

// India (and unknown) bills in INR paise; everyone else in USD cents — see
// lib/geo.js's currencyForCountry for why unknown must stay on the INR side.
// Shared by order creation and verification so both always agree on which
// amount a given user/currency should be charged.
function expectedAmountFor(currency, plan, billingPeriod) {
  return currency === "USD" ? priceUsdCents(plan, billingPeriod) : priceInrPaise(plan, billingPeriod);
}

// GET /api/billing/status → { configured, provider, keyId } for the client.
app.get("/api/billing/status", requireAuth, (_req, res) => {
  res.json({
    configured: razorpay.isEnabled(),
    provider: "razorpay",
    keyId: razorpay.isEnabled() ? razorpay.keyId() : null,
  });
});

// One-time plan purchases are gone: Pro / Max are subscription-only. These
// paths stay as explicit 410s so a stale client gets a clear message, not a 404.
app.post(["/api/payments/razorpay/order", "/api/payments/razorpay/verify"], requireAuth, (_req, res) => {
  res.status(410).json({ error: "use_subscriptions", message: "Plans are now recurring subscriptions. Reload the page." });
});

// POST /api/payments/coupon  body: { code, billingPeriod?, dry? }
//   A free_all coupon grants its plan (coupons.plan) for one term, no payment. dry=true only checks it.
//   → { ok, plan, current_period_end } | { ok, dry: true, kind, plan }
app.post(
  "/api/payments/coupon",
  couponIpLimiter,
  requireAuth,
  checkoutLimiter,
  (req, res) => withUserLock(req.user.id, async () => {
    let redeemed = null;
    let creditedPaise = 0;
    try {
      const code = normCouponCode(req.body && req.body.code);
      if (!code) return res.status(400).json({ error: "coupon_invalid", message: COUPON_MESSAGES.coupon_invalid });
      let billingPeriod = PERIODS.includes(req.body && req.body.billingPeriod) ? req.body.billingPeriod : "monthly";
      const peek = await redeemCoupon(supabaseAdmin, { code, userId: req.user.id, target: "plan", dry: true });
      if (peek.kind !== "free_all" && peek.kind !== "wallet_credit") {
        return res.status(400).json({ error: "coupon_not_applicable", message: "This coupon works on AutoApply packs, not plans." });
      }
      const existing = await loadSubscription(supabaseAdmin, "user_id", req.user.id);
      const hasPlan = !!existing && effectivePlanFromRow(existing) !== "free";
      // wallet_credit: credits the wallet and grants the plan only when the user has none (a paid plan is left alone)
      if (hasPlan && peek.kind !== "wallet_credit") {
        return res.status(409).json({ error: "already_subscribed", message: "You already have an active plan." });
      }
      // Coupons grant a monthly term unless the coupon row explicitly allows yearly (sql/50).
      // Fail closed: a missing column / read error means monthly.
      if (billingPeriod === "yearly") {
        const { data: cRow, error: cErr } = await supabaseAdmin.from("coupons").select("allow_yearly").eq("code", code).maybeSingle();
        if (cErr || !cRow || cRow.allow_yearly !== true) billingPeriod = "monthly";
      }
      if (req.body && req.body.dry) return res.json({ ok: true, dry: true, kind: peek.kind, plan: peek.plan });

      // The coupon's plan replaces the row: end an old unpaid / failed subscription first, before anything is redeemed.
      if (!hasPlan) {
        const check = await checkBeforeReplacing(existing, razorpay);
        if (!check.ok) return res.status(check.status).json({ error: check.error, message: check.message, retryable: !!check.retryable });
      }

      redeemed = await redeemCoupon(supabaseAdmin, { code, userId: req.user.id, target: "plan" });
      const plan = redeemed.plan;
      if (redeemed.kind === "wallet_credit") {
        if (redeemed.creditPaise > 0) {
          const { error: wErr } = await supabaseAdmin.rpc("aa_wallet_adjust", {
            p_user: req.user.id,
            p_delta: redeemed.creditPaise,
            p_kind: "adjust",
            p_key: `coupon:${redeemed.redemptionId}`,
            p_note: `coupon ${code}`,
          });
          if (wErr) throw wErr;
          creditedPaise = redeemed.creditPaise;
        }
        if (hasPlan) return res.json({ ok: true, plan: effectivePlanFromRow(existing), current_period_end: existing.current_period_end, credited_paise: creditedPaise });
        billingPeriod = "monthly";
      }
      const end = computePeriodEnd({ termDays: TERM_DAYS[billingPeriod], existing, plan });
      const { error } = await supabaseAdmin.from("subscriptions").upsert(
        {
          ...CLEAN_ROW,
          user_id: req.user.id,
          plan,
          status: "active",
          provider: "coupon",
          provider_customer_id: null,
          provider_subscription_id: `coupon_${redeemed.redemptionId}`,
          billing_period: billingPeriod,
          current_period_end: end.toISOString(),
        },
        { onConflict: "user_id" },
      );
      if (error) throw error;
      invalidateUser(req.user.id);
      res.json({ ok: true, plan, current_period_end: end.toISOString(), credited_paise: creditedPaise });
    } catch (err) {
      if (redeemed && !creditedPaise) await releaseCoupon(supabaseAdmin, redeemed.redemptionId);
      if (err instanceof CouponError) return res.status(400).json({ error: err.code, message: err.message });
      console.error("[payments/coupon]", redact((err && (err.stack || err.message)) || String(err)));
      res.status(500).json({ error: "coupon_failed" });
    }
  }),
);

// ── Razorpay Subscriptions (recurring, in-page checkout) ────────────
// create -> open the Checkout modal with the subscription_id -> verify the
// callback signature (payment_id|subscription_id) -> the webhook is the
// long-term source of truth for status / renewals / failures.

// Map Razorpay subscription status -> our subscriptions.status.
// NOTE: 'authenticated' (mandate registered, first charge still pending) is NOT
// access: only 'active' (activated / charged) grants a plan.
function subStatusFromRazorpay(rzpStatus) {
  const s = String(rzpStatus || "").toLowerCase();
  if (s === "active") return "active";
  if (s === "halted" || s === "cancelled" || s === "expired") return s;
  if (s === "completed") return "cancelled";
  if (s === "pending") return "past_due";
  return "created"; // created / authenticated / anything unknown
}

const resolveRzpPlan = (id) => razorpay.planFromRazorpayPlanId(id);

async function userCurrency(userId) {
  return currencyForCountry(await getUserCountry(userId));
}

const PRICE_ERRORS = {
  price_mismatch: "We can't open checkout right now because of a pricing problem on our side. You have not been charged.",
  price_unverified: "We could not confirm the price with the payment provider. You have not been charged. Please try again in a minute.",
  price_changed: "The price has changed. Reload the page to see it.",
};
/** Answer a refused price check (services/razorpay.js). -> true when handled */
function sendPriceError(res, err) {
  const message = err && PRICE_ERRORS[err.code];
  if (!message) return false;
  res.status(err.status).json({ error: err.code, message });
  return true;
}
/** Razorpay's fixed plan amount, the site price and the price on the user's screen must all agree. */
async function assertCheckoutPrice({ planIdValue, plan, period, currency, shown }) {
  const amount = expectedAmountFor(currency, plan, period);
  razorpay.assertShownPrice(shown, { amount, currency });
  await razorpay.assertPlanPrice({ planIdValue, amount, currency, period });
}

// GET /api/subscriptions/status -> { enabled, configured, currency, keyId }
//   enabled    : kill switch (RAZORPAY_SUBSCRIPTIONS_ENABLED)
//   configured : enabled AND keys + the 4 plan ids for THIS user's currency
// When !configured the pricing page shows "coming soon" (never a one-time fallback).
app.get("/api/subscriptions/status", requireAuth, async (req, res) => {
  const currency = await userCurrency(req.user.id);
  res.json({
    enabled: razorpay.subscriptionsEnabled(),
    configured: razorpay.subscriptionsConfigured(currency),
    currency,
    keyId: razorpay.isEnabled() ? razorpay.keyId() : null,
  });
});

// POST /api/subscriptions/create  body: { plan:'pro'|'max', billingPeriod:'monthly'|'yearly', shown?:{amount,currency} }
//   -> { subscription_id, short_url, keyId, currency }
app.post(
  "/api/subscriptions/create",
  requireAuth,
  checkoutLimiter,
  (req, res) => withUserLock(req.user.id, async () => {
    try {
      const { plan, billingPeriod } = req.body || {};
      assert(PAID_PLANS.includes(plan), "plan must be 'pro' or 'max'.");
      assert(PERIODS.includes(billingPeriod), "billingPeriod must be 'monthly' or 'yearly'.");

      const currency = await userCurrency(req.user.id);
      if (!razorpay.subscriptionsConfigured(currency)) {
        return res.status(503).json({ error: "subscriptions_unconfigured" });
      }
      const rzpPlanId = razorpay.planId(plan, billingPeriod, currency);
      if (!rzpPlanId) return res.status(400).json({ error: "plan_not_configured" });
      await assertCheckoutPrice({ planIdValue: rzpPlanId, plan, period: billingPeriod, currency, shown: req.body.shown });

      // Prevent double subscriptions: any live paid access (recurring, legacy
      // term, coupon, grant) blocks a new one until it ends or is changed.
      // An unpaid checkout for the same plan is opened again; any other old
      // subscription is ended at Razorpay before its row is replaced.
      const curSub = await loadSubscription(supabaseAdmin, "user_id", req.user.id);
      const check = await checkBeforeReplacing(curSub, razorpay, { reusePlanId: rzpPlanId });
      if (!check.ok) {
        return res.status(check.status).json({ error: check.error, message: check.message, retryable: !!check.retryable });
      }
      if (check.reuse) {
        return res.json({
          subscription_id: check.reuse.id,
          short_url: check.reuse.short_url || null,
          keyId: razorpay.keyId(),
          currency,
        });
      }

      // Reuse (or create) one Razorpay customer per user.
      const { data: prof } = await supabaseAdmin
        .from("profiles")
        .select("razorpay_customer_id")
        .eq("id", req.user.id)
        .maybeSingle();
      let customerId = prof?.razorpay_customer_id || null;
      if (!customerId) {
        const cust = await razorpay.createCustomer({
          email: req.user.email,
          notes: { user_id: req.user.id },
        });
        customerId = cust && cust.id;
        if (customerId) {
          await supabaseAdmin
            .from("profiles")
            .update({ razorpay_customer_id: customerId })
            .eq("id", req.user.id)
            .then(({ error }) => error && console.warn("[subscriptions] save customer_id:", redact(error.message)));
        }
      }

      const totalCount = billingPeriod === "yearly" ? 10 : 120;
      const sub = await razorpay.createSubscription({
        planIdValue: rzpPlanId,
        customerId,
        totalCount,
        notes: { user_id: req.user.id, plan, billingPeriod, currency },
      });

      // Persist the 'created' row BEFORE opening checkout: webhooks only act on
      // a row whose provider_subscription_id matches, so this must succeed.
      const { error: upErr } = await supabaseAdmin.from("subscriptions").upsert(
        {
          ...CLEAN_ROW,
          user_id: req.user.id,
          plan,
          status: "created",
          provider: "razorpay",
          provider_customer_id: customerId,
          provider_subscription_id: sub.id,
          provider_plan_id: rzpPlanId,
          subscription_short_url: sub.short_url || null,
          billing_period: billingPeriod,
          currency,
        },
        { onConflict: "user_id" },
      );
      if (upErr) {
        console.error("[subscriptions/create] could not save row:", redact(upErr.message));
        // Nobody has seen this subscription yet; do not leave it open without a row.
        await razorpay.cancelSubscription(sub.id, false).catch(() => {});
        return res.status(500).json({ error: "create_failed" });
      }
      invalidateUser(req.user.id);

      res.json({
        subscription_id: sub.id,
        short_url: sub.short_url || null,
        keyId: razorpay.keyId(),
        currency,
      });
    } catch (err) {
      if (sendPriceError(res, err)) return;
      const status = Number(err && err.status) || 500;
      if (status === 400) return res.status(400).json({ error: err.message || "Invalid request." });
      if (status === 503) return res.status(503).json({ error: "subscriptions_unconfigured" });
      console.error("[subscriptions/create]", redact((err && err.message) || String(err)));
      res.status(502).json({ error: "create_failed" });
    }
  }),
);

// POST /api/subscriptions/verify
//   body: { razorpay_payment_id, razorpay_subscription_id, razorpay_signature }
//   -> { ok, plan, status }   (200 only when the signature is valid)
// Signature = HMAC(payment_id|subscription_id). Access is then taken from
// Razorpay's own record of the subscription (fail closed), never the client.
app.post(
  "/api/subscriptions/verify",
  requireAuth,
  checkoutLimiter,
  async (req, res) => {
    try {
      if (!razorpay.isEnabled()) {
        return res.status(503).json({ error: "subscriptions_unconfigured" });
      }
      const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature } = req.body || {};
      if (!razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature) {
        return res.status(400).json({ error: "missing_fields" });
      }
      const ok = razorpay.verifySubscriptionSignature({
        paymentId: razorpay_payment_id,
        subscriptionId: razorpay_subscription_id,
        signature: razorpay_signature,
      });
      if (!ok) return res.status(400).json({ error: "signature_mismatch" });

      const stored = await loadSubscription(supabaseAdmin, "provider_subscription_id", razorpay_subscription_id);
      if (!stored || String(stored.user_id) !== String(req.user.id)) {
        return res.status(400).json({ error: "subscription_mismatch" });
      }

      const sub = await razorpay.fetchSubscription(razorpay_subscription_id);
      if (!sub) return res.status(503).json({ error: "subscription_lookup_failed", retryable: true });

      let status = stored.status;
      if (String(sub.status) === "active") {
        const r = reduceSubscriptionEvent({
          event: "subscription.activated",
          entity: sub,
          subscriptionId: sub.id,
          stored,
          resolvePlan: resolveRzpPlan,
        });
        if (r.action === "patch") {
          const { error } = await supabaseAdmin
            .from("subscriptions")
            .update(r.patch)
            .eq("user_id", req.user.id)
            .eq("provider_subscription_id", razorpay_subscription_id);
          if (error) throw error;
          status = "active";
        }
      } else {
        // authenticated / created: the first charge is still settling. The
        // activated / charged webhook completes it; the client keeps polling.
        status = subStatusFromRazorpay(sub.status);
      }
      invalidateUser(req.user.id);
      res.json({ ok: true, plan: stored.plan, status, processing: status !== "active" });
    } catch (err) {
      console.error("[subscriptions/verify]", redact((err && (err.stack || err.message)) || String(err)));
      res.status(500).json({ error: "verify_failed" });
    }
  },
);

// POST /api/subscriptions/cancel -> { ok, cancel_at_period_end, current_period_end }
// Cancels at the END of the paid cycle (cancel_at_cycle_end=1): access continues
// until current_period_end, then the user is Free. No refund (see terms).
app.post("/api/subscriptions/cancel", requireAuth, checkoutLimiter, async (req, res) => {
  try {
    if (!razorpay.isEnabled()) return res.status(503).json({ error: "subscriptions_unconfigured" });
    const row = await loadSubscription(supabaseAdmin, "user_id", req.user.id);
    const subId = String((row && row.provider_subscription_id) || "");
    if (!row || row.provider !== "razorpay" || !subId.startsWith("sub_")) {
      return res.status(400).json({ error: "not_cancellable", message: "This plan does not renew, so there is nothing to cancel. It simply ends on its end date." });
    }
    if (row.cancel_at_period_end || row.status === "cancelled") {
      return res.json({ ok: true, already: true, cancel_at_period_end: true, current_period_end: row.current_period_end });
    }
    // Also for a halted / past-grace subscription: it gives no access here but Razorpay may still charge it.
    await stopRenewal(subId, razorpay);
    const { error } = await supabaseAdmin
      .from("subscriptions")
      .update({
        cancel_at_period_end: true,
        cancelled_at: new Date().toISOString(),
        pending_plan: null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", req.user.id)
      .eq("provider_subscription_id", subId);
    if (error) throw error;
    invalidateUser(req.user.id);
    res.json({ ok: true, cancel_at_period_end: true, current_period_end: row.current_period_end });
  } catch (err) {
    if (err && err.code === "subscription_processing") return res.status(409).json({ error: err.code, message: err.message });
    console.error("[subscriptions/cancel]", redact((err && (err.stack || err.message)) || String(err)));
    res.status(Number(err && err.status) === 502 ? 502 : 500).json({ error: "cancel_failed" });
  }
});

// POST /api/subscriptions/change  body: { plan: 'pro'|'max' }
// Pro <-> Max on the SAME subscription (Razorpay update, effective at the next
// renewal), so there is never a second active subscription. Same billing period
// and currency only; otherwise 409 change_unsupported (cancel, then re-subscribe
// when the term ends).
app.post("/api/subscriptions/change", requireAuth, checkoutLimiter, async (req, res) => {
  try {
    const { plan } = req.body || {};
    assert(PAID_PLANS.includes(plan), "plan must be 'pro' or 'max'.");
    const row = await loadSubscription(supabaseAdmin, "user_id", req.user.id);
    const subId = String((row && row.provider_subscription_id) || "");
    if (!row || row.provider !== "razorpay" || !subId.startsWith("sub_") || row.status !== "active" || effectivePlanFromRow(row) === "free") {
      return res.status(400).json({ error: "not_changeable" });
    }
    if (row.cancel_at_period_end) return res.status(409).json({ error: "cancelling", message: "This plan is set to end. Subscribe again after it ends." });
    if (plan === row.plan) return res.status(400).json({ error: "same_plan" });
    const cur = resolveRzpPlan(row.provider_plan_id) || { period: row.billing_period, currency: row.currency || "INR" };
    const target = razorpay.planId(plan, cur.period, cur.currency);
    if (!target) return res.status(409).json({ error: "change_unsupported" });
    await assertCheckoutPrice({ planIdValue: target, plan, period: cur.period, currency: cur.currency, shown: req.body.shown });
    await razorpay.scheduleSubscriptionPlanChange(subId, target);
    const { error } = await supabaseAdmin
      .from("subscriptions")
      .update({ pending_plan: plan, updated_at: new Date().toISOString() })
      .eq("user_id", req.user.id)
      .eq("provider_subscription_id", subId);
    if (error) throw error;
    invalidateUser(req.user.id);
    res.json({ ok: true, pending_plan: plan, effective_at: row.current_period_end });
  } catch (err) {
    if (sendPriceError(res, err)) return;
    const status = Number(err && err.status) || 500;
    if (status === 400) return res.status(400).json({ error: err.message || "Invalid request." });
    if (status === 409) return res.status(409).json({ error: "change_unsupported", message: "Your payment method can't switch plans in place. Cancel at period end and subscribe to the other plan after it ends." });
    console.error("[subscriptions/change]", redact((err && (err.stack || err.message)) || String(err)));
    res.status(500).json({ error: "change_failed" });
  }
});

// Resolve the subscription id behind a payment.failed (payments only sometimes
// carry subscription_id; otherwise go through their invoice).
async function subscriptionIdForPayment(payment) {
  if (!payment) return null;
  if (payment.subscription_id) return String(payment.subscription_id);
  if (payment.invoice_id) {
    const inv = await razorpay.fetchInvoice(payment.invoice_id);
    if (inv && inv.subscription_id) return String(inv.subscription_id);
  }
  return null;
}

// POST /api/webhooks/razorpay — subscription lifecycle. No auth; the X-Razorpay-
// Signature header (HMAC of the raw body with RAZORPAY_WEBHOOK_SECRET) is the
// authenticity check. Uses the global express.json `verify` hook for req.rawBody.
// Per-event rules live in lib/subscriptionEvents.js (unit-tested).
app.post("/api/webhooks/razorpay", async (req, res) => {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
    return res.status(503).json({ error: "webhook_unconfigured" });
  }
  if (!razorpay.verifyWebhookSignature(req.rawBody, req.get("X-Razorpay-Signature"))) {
    return res.status(401).json({ error: "bad_signature" });
  }

  const eventId = String(req.get("x-razorpay-event-id") || "").slice(0, 128) || null;
  let eventClaimed = false;
  try {
    const event = String(req.body && req.body.event) || "";
    const eventCreatedMs = Number(req.body && req.body.created_at) * 1000 || null;

    // Retried / replayed deliveries carry the same event id: ack and skip.
    if (eventId) {
      const isNew = await claimWebhookEvent(eventId, event);
      if (!isNew) return res.status(200).json({ ok: true, duplicate: true });
      eventClaimed = true;
    }

    // AutoApply wallet top-ups (order.paid, order notes.kind === 'wallet_topup'): credit once. null = not ours.
    const wt = await handleWalletWebhook({ db: supabaseAdmin, body: req.body });
    if (wt) return res.status(200).json(wt);

    // AutoApply packs (legacy, retired: order notes.kind === 'autoapply'): payment.captured /
    // order.paid -> idempotent batch 'paid' + ledger 'purchase'. null = not ours.
    const aa = await handleAutoApplyWebhook({ db: supabaseAdmin, body: req.body });
    if (aa) return res.status(200).json(aa);

    // LEGACY ONLY: an in-flight one-time plan order paid before the switch to
    // subscriptions (the order route is gone, so no new ones exist). Grants the
    // term it was bought for; idempotent via processed_payments.
    if (event === "order.paid") {
      const order = req.body?.payload?.order?.entity;
      const n = (order && order.notes) || {};
      if (!order || !PAID_PLANS.includes(n.plan) || !PERIODS.includes(n.billingPeriod) || !n.user_id) {
        return res.status(202).json({ ok: true, note: "order.paid: not a plan order" });
      }
      const paid = Number(order.amount_paid ?? order.amount);
      if (paid !== recordedAmountFor(order, n.plan, n.billingPeriod) || Number(order.amount) !== paid) {
        console.warn("[rzp-webhook] order.paid amount mismatch", redact(JSON.stringify({ id: order.id, paid })));
        return res.status(202).json({ ok: true, note: "amount mismatch" });
      }
      const payment = req.body?.payload?.payment?.entity;
      const paymentId = (payment && payment.id) || `order_${order.id}`;
      const claim = await claimPayment({
        payment_id: paymentId,
        order_id: order.id,
        user_id: n.user_id,
        plan: n.plan,
        billing_period: n.billingPeriod,
        amount: paid,
        currency: order.currency || null,
        source: "webhook",
      });
      if (!claim.claimed) {
        return res.status(200).json({ ok: true, duplicate: true, note: "payment already processed" });
      }
      try {
        const existing = await loadSubscription(supabaseAdmin, "user_id", n.user_id);
        // A term may extend another one-time term, never replace a recurring subscription or an admin grant.
        const oneTime = !!existing && !existing.admin_grant && !String(existing.provider_subscription_id || "").startsWith("sub_");
        const check = oneTime ? { ok: true } : await checkBeforeReplacing(existing, razorpay);
        if (!check.ok && check.retryable) throw new Error(check.error);
        if (!check.ok) {
          console.error(`[rzp-webhook] ALERT: paid order ${order.id} (user ${n.user_id}) not granted: ${check.error}; needs a manual look`);
          return res.status(200).json({ ok: true, note: "not granted" });
        }
        const end = computePeriodEnd({ termDays: TERM_DAYS[n.billingPeriod], existing, plan: n.plan }).toISOString();
        const { error: upErr } = await supabaseAdmin.from("subscriptions").upsert(
          {
            ...CLEAN_ROW,
            user_id: n.user_id,
            plan: n.plan,
            status: "active",
            provider: "razorpay",
            provider_subscription_id: order.id, // UNIQUE per order — idempotent
            billing_period: n.billingPeriod,
            current_period_end: end,
          },
          { onConflict: "user_id" },
        );
        if (upErr) throw upErr;
        await recordPaymentPeriodEnd(paymentId, end).catch(() => {});
      } catch (grantErr) {
        await releasePayment(paymentId).catch(() => {});
        throw grantErr;
      }
      invalidateUser(n.user_id);
      return res.status(200).json({ ok: true, granted: n.plan });
    }

    if (!HANDLED_EVENTS.has(event)) {
      return res.status(200).json({ ok: true, ignored: event });
    }

    const entity = req.body?.payload?.subscription?.entity || null;
    const payment = req.body?.payload?.payment?.entity || null;
    const subId = entity ? entity.id || entity.subscription_id : await subscriptionIdForPayment(payment);
    if (!subId) {
      return res.status(202).json({ ok: true, note: "no subscription id" });
    }

    // Look the row up BY subscription id: an event for any subscription other
    // than the one currently stored on the user's row finds nothing (or is
    // rejected by the reducer) and can never overwrite a newer subscription.
    // A failed read throws (500), so Razorpay sends the event again.
    const stored = await loadSubscription(supabaseAdmin, "provider_subscription_id", subId);

    // audit row per charge (UNIQUE payment_id: repeats are harmless)
    const saveAudit = (audit) =>
      audit &&
      claimPayment(audit).catch((e) => {
        console.warn("[rzp-webhook] audit row failed:", redact(String((e && e.message) || e)));
      });

    // Paid, but no row points at this subscription: alert, and restore access when that is safe.
    if (!stored && (event === "subscription.activated" || event === "subscription.charged")) {
      const r = await recoverPaidSubscription({
        db: supabaseAdmin, rz: razorpay, subId, event, payment, eventCreatedMs, resolvePlan: resolveRzpPlan,
      });
      if (r.recovered) {
        await saveAudit(r.audit);
        invalidateUser(r.userId);
      }
      return res.status(200).json({ ok: true, recovered: r.recovered });
    }

    const result = reduceSubscriptionEvent({
      event,
      entity,
      payment,
      subscriptionId: subId,
      stored,
      eventCreatedMs,
      resolvePlan: resolveRzpPlan,
    });
    if (result.action === "ignore") {
      await saveAudit(result.audit);
      if (result.reason !== "stale_event") {
        console.warn(`[rzp-webhook] ${event} ${redact(String(subId))} ignored: ${result.reason}`);
      }
      return res.status(200).json({ ok: true, ignored: result.reason });
    }

    const { error } = await supabaseAdmin
      .from("subscriptions")
      .update(result.patch)
      .eq("user_id", stored.user_id)
      .eq("provider_subscription_id", subId);
    if (error) throw error;

    await saveAudit(result.audit);

    invalidateUser(stored.user_id);
    res.status(200).json({ ok: true });
  } catch (err) {
    if (eventClaimed) await releaseWebhookEvent(eventId).catch(() => {});
    console.error("[rzp-webhook]", redact((err && (err.stack || err.message)) || String(err)));
    res.status(500).json({ error: "processing_failed" }); // Razorpay retries
  }
});

// ── AutoApply API (routes/autoapply.js) ─────────────────────────────
// Off until AUTOAPPLY_ENABLED=1 on Railway (workers, mail and keys must be set up first).
app.use("/api/autoapply", (_req, res, next) =>
  process.env.AUTOAPPLY_ENABLED === "1"
    ? next()
    : res.status(404).json({ error: { code: "not_enabled", message: "AutoApply is not available yet." } }),
);
app.use("/api/autoapply/orders/coupon", couponIpLimiter);
app.post("/api/autoapply/orders", couponIpGate);
app.use(
  "/api/autoapply",
  createAutoApplyRouter({ limiters: { checkout: checkoutLimiter, write: catalogLimiter } }),
);
// All-roles onboarding and AI job titles: off until ALL_ROLES_ENABLED=1 (lib/autoapply/allRoles.js).
app.use("/api/onboarding", createOnboardingRouter());
app.use("/api/titles", createTitlesRouter());
// The Auto Apply cart: off until APPLY_CART_ENABLED=1 and sql/84 (lib/applyCart.js). Uses the live jobs file.
app.use("/api/cart", createCartRouter({ index: jobsSection.index }));
// Public market totals (/market): off until MARKET_ENABLED=1. MARKET_FIXTURES=1 is sample data for a local preview.
const marketSample = fixturesAllowed();
if (process.env.MARKET_FIXTURES === "1" && !marketSample) console.warn("[market] MARKET_FIXTURES is ignored in production");
const marketService = createMarketService(marketSample ? { db: memoryDb(marketFixtureTables()), sample: true } : { db: supabaseAdmin });
app.use("/api/market", createMarketRouter({ service: marketService, limiter: catalogLimiter }));
// Hiring contacts for signed-in users: off until LEADS_ENABLED=1 (sql/80_leads.sql).
app.use("/api/leads", createLeadsRouter({ service: createLeadsService({ db: supabaseAdmin }), auth: requireAuth, limiter: makeLimiter({ windowMs: 60 * 1000, max: 60 }) }));

// ── Blog (public) ──────────────────────────────────────────────────
// The `blogs` table (sql/13) is RLS-readable for published rows; these routes
// proxy it so the client stays consistent and responses are cacheable.
app.get("/api/blog", catalogLimiter, async (_req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("blogs")
      .select("slug, title, excerpt, category, reading_time_minutes, published_at, cover_image_url")
      .eq("published", true)
      .order("published_at", { ascending: false });
    if (error) throw error;
    res
      .set("Cache-Control", "public, max-age=0, s-maxage=300")
      .json({ posts: data || [] });
  } catch (err) {
    // Table not created yet → empty list, not a 500.
    if (/does not exist|schema cache|Could not find the table/i.test(String(err.message || err))) {
      return res.json({ posts: [], notReady: true });
    }
    fail(res, err, "blog/list", "Failed to load blog posts.");
  }
});

app.get("/api/blog/:slug", catalogLimiter, async (req, res) => {
  try {
    const slug = String(req.params.slug || "").slice(0, 200);
    const { data, error } = await supabaseAdmin
      .from("blogs")
      .select("slug, title, excerpt, content, category, reading_time_minutes, published_at, updated_at, cover_image_url, meta_title, meta_description")
      .eq("slug", slug)
      .eq("published", true)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: "not_found" });
    res.set("Cache-Control", "public, max-age=0, s-maxage=300").json({ post: data });
  } catch (err) {
    fail(res, err, "blog/post", "Failed to load the blog post.");
  }
});


// SPA + SEO fallback: for any non-/api route, serve the built index.html with a
// route-aware <head> — correct <title>, description, canonical, Open Graph +
// Twitter Card tags, and (blog posts) JSON-LD — injected into the RAW HTML
// before any JS runs. Private app routes get an explicit noindex. Registered
// AFTER all /api routes. Only active on this Express-served path (production /
// `npm run serve`); the Vite dev server on :5173 serves the plain template.
const NEW_UI = process.env.VITE_NEW_UI === "1";
const INDEX_HTML = path.join(__dirname, "dist", "index.html");
const INDEX_TEMPLATE = existsSync(INDEX_HTML)
  ? readFileSync(INDEX_HTML, "utf8")
  : null;

// ── robots.txt (dynamic so the Sitemap: line uses the real origin) ──────────
// Allow public/indexable routes; disallow the API and every authenticated app
// route. User-triggered fetchers ignore robots.txt by design — the private
// routes also carry a noindex meta (see the SEO fallback below) as the real
// guard; this file is the crawl-budget hint.
//
// /dsa, /lld, /hld and /interview were previously disallowed here (and
// separately noindexed in seoHead.js) even though none of them require auth
// — that combination hid the entire product from Google. Both were lifted
// together; see seoHead.js's classifyRoute for the per-route detail (e.g.
// /hld/:id practice-workspace pages stay noindex, only /hld the list page
// is crawlable).
app.get("/robots.txt", (req, res) => {
  const base = baseUrl(req);
  const publicAllows = [
    "Allow: /",
    "Allow: /optimizer",
    "Allow: /pricing",
    "Allow: /terms",
    "Allow: /privacy",
    "Allow: /refunds",
    "Allow: /contact",
    "Allow: /about",
    "Allow: /faq",
    "Allow: /questions",
    "Allow: /legal/",
    "Allow: /blog",
    "Allow: /dsa",
    "Allow: /lld",
    "Allow: /hld",
    "Allow: /interview",
    "Allow: /market",
  ];
  const disallows = [
    "Disallow: /api/",
    "Disallow: /auth",
    "Disallow: /profile",
    "Disallow: /dashboard",
    "Disallow: /referrals",
    "Disallow: /hld/",
  ];
  const aiBots = [
    "OAI-SearchBot",
    "ChatGPT-User",
    "GPTBot",
    "Claude-SearchBot",
    "ClaudeBot",
    "anthropic-ai",
    "PerplexityBot",
    "Perplexity-User",
    "Google-Extended",
    "GoogleOther",
    "Bytespider",
    "Applebot-Extended",
    "CCBot",
  ];
  const lines = [
    "User-agent: *",
    ...publicAllows,
    ...disallows,
    "",
  ];
  for (const bot of aiBots) {
    lines.push(`User-agent: ${bot}`);
    lines.push(...publicAllows);
    lines.push(...disallows);
    lines.push("");
  }
  lines.push(`Sitemap: ${base}/sitemap.xml`);
  lines.push("");
  res.type("text/plain").send(lines.join("\n"));
});

// ── sitemap.xml (dynamic: static public pages + every published blog post,
// DSA company page and LLD problem) ──────────────────────────────────────
app.get("/sitemap.xml", async (req, res) => {
  const base = baseUrl(req);
  const urls = [
    { loc: `${base}/`, priority: "1.0", changefreq: "weekly" },
    { loc: `${base}/optimizer`, priority: "1.0", changefreq: "weekly" },
    ...(NEW_UI && jobsEnabled() ? [{ loc: `${base}/jobs`, priority: "1.0", changefreq: "daily" }] : []),
    { loc: `${base}/prepare`, priority: "0.9", changefreq: "weekly" },
    { loc: `${base}/dsa`, priority: "0.9", changefreq: "weekly" },
    { loc: `${base}/lld`, priority: "0.9", changefreq: "weekly" },
    { loc: `${base}/hld`, priority: "0.8", changefreq: "weekly" },
    { loc: `${base}/interview`, priority: "0.8", changefreq: "weekly" },
    { loc: `${base}/pricing`, priority: "0.8", changefreq: "monthly" },
    { loc: `${base}/blog`, priority: "0.7", changefreq: "weekly" },
    { loc: `${base}/terms`, priority: "0.3", changefreq: "yearly" },
    { loc: `${base}/privacy`, priority: "0.3", changefreq: "yearly" },
    { loc: `${base}/refunds`, priority: "0.3", changefreq: "yearly" },
    { loc: `${base}/contact`, priority: "0.4", changefreq: "yearly" },
    { loc: `${base}/about`, priority: "0.4", changefreq: "monthly" },
    { loc: `${base}/faq`, priority: "0.4", changefreq: "monthly" },
    { loc: `${base}/legal/privacy`, priority: "0.2", changefreq: "yearly" },
    { loc: `${base}/legal/terms`, priority: "0.2", changefreq: "yearly" },
    { loc: `${base}/legal/guidelines`, priority: "0.2", changefreq: "yearly" },
  ];
  try {
    const { data } = await supabaseAdmin
      .from("blogs")
      .select("slug,updated_at,published_at")
      .eq("published", true)
      .order("published_at", { ascending: false });
    for (const b of data || []) {
      urls.push({
        loc: `${base}/blog/${encodeURIComponent(b.slug)}`,
        lastmod: (b.updated_at || b.published_at || "").slice(0, 10) || undefined,
        priority: "0.6",
        changefreq: "monthly",
      });
    }
  } catch (e) {
    console.warn("[seo] sitemap blog query failed", redact(String(e && e.message)));
  }
  try {
    // "company" is a text[] column (verified against the live schema on
    // 2026-09-13) — each row can list multiple companies, so we fan out over
    // the array instead of reading a scalar "company_name".
    const data = await fetchAllRows("leetcode_company_problems", "company", "id", true);
    const seen = new Set();
    for (const row of data) {
      const companies = (row && row.company) || [];
      for (const raw of companies) {
        if (!raw) continue;
        const slug = String(raw)
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        urls.push({ loc: `${base}/dsa/company/${slug}`, priority: "0.6", changefreq: "monthly" });
      }
    }
  } catch (e) {
    console.warn("[seo] sitemap dsa-company query failed", redact(String(e && e.message)));
  }
  try {
    // "slug" confirmed against the live lld_problems schema on 2026-09-13.
    const { data } = await supabaseAdmin.from("lld_problems").select("slug, updated_at, created_at").limit(2000);
    for (const row of data || []) {
      if (row && row.slug) {
        urls.push({
          loc: `${base}/lld/${encodeURIComponent(row.slug)}`,
          lastmod: (row.updated_at || row.created_at || "").slice(0, 10) || undefined,
          priority: "0.6",
          changefreq: "monthly",
        });
      }
    }
  } catch (e) {
    console.warn("[seo] sitemap lld query failed", redact(String(e && e.message)));
  }
  if (marketEnabled()) {
    try {
      // only when there are numbers, and only roles with enough of them (sample data is never listed)
      const roles = marketSample ? [] : await marketService.indexable();
      if (roles.length) {
        urls.push({ loc: `${base}/market`, priority: "0.8", changefreq: "daily" });
        for (const role of roles) urls.push({ loc: rolePath(`${base}/market`, role), priority: "0.6", changefreq: "daily" });
      }
    } catch (e) {
      console.warn("[seo] sitemap market query failed", redact(String(e && e.message)));
    }
  }
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map((u) => {
        const parts = [`    <loc>${escapeHtml(u.loc)}</loc>`];
        if (u.lastmod) parts.push(`    <lastmod>${u.lastmod}</lastmod>`);
        if (u.changefreq) parts.push(`    <changefreq>${u.changefreq}</changefreq>`);
        if (u.priority) parts.push(`    <priority>${u.priority}</priority>`);
        return `  <url>\n${parts.join("\n")}\n  </url>`;
      })
      .join("\n") +
    "\n</urlset>\n";
  res.type("application/xml").set("Cache-Control", "public, max-age=0, s-maxage=600").send(body);
});

// ── SSR-lite helpers ─────────────────────────────────────────────
// Rendered HTML is cached per route (pre-nonce) for 2 minutes; the per-request
// CSP nonce is stamped onto inline <script>s at send time.
const SSR_TTL_MS = 120_000;
const SSR_MAX = 300;
/** @type {Map<string, { html: string, cc: string, exp: number }>} */
const ssrCache = new Map();

function stampNonce(html, nonce) {
  if (!nonce) return html;
  // Inline executable scripts only: no src= and not a JSON data block.
  return html.replace(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/(?:ld\+)?json")([^>]*)>/g, `<script nonce="${nonce}"$1>`);
}

// The old company pages are gone: 410 makes search engines drop them. /jobs is the redesign's job search (VITE_NEW_UI=1); without it, it goes home.
app.get(/^\/jobs(\/.*)?$/, (req, res, next) => {
  if (NEW_UI && /^\/jobs\/?$/.test(req.path)) return next();
  if (!/^\/jobs\/company\//.test(req.path)) return res.redirect(301, "/");
  res.set("Cache-Control", "public, max-age=3600");
  res.status(410).type("html").send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Page removed | Vloombox</title><body style="font-family:system-ui;max-width:32rem;margin:15vh auto;padding:0 20px;line-height:1.5"><h1>This page was removed</h1><p>Vloombox no longer lists jobs by company. We apply to matching jobs for you instead.</p><p><a href="/">Go to Vloombox</a></p>');
});

app.get(/^(?!\/api).*/, async (req, res, next) => {
  if (!INDEX_TEMPLATE) return next(); // dev / no build

  // A path with a file extension that no static handler claimed is a missing
  // file, not an SPA route: 404 instead of serving the HTML shell.
  if (/\.[A-Za-z0-9]{1,8}$/.test(req.path)) {
    return res.status(404).type("text/plain").send("Not found");
  }

  // Stamp the CSP nonce on every HTML string sent from this handler.
  const rawSend = res.send.bind(res);
  res.send = (body) =>
    rawSend(typeof body === "string" ? stampNonce(body, res.locals.cspNonce) : body);

  const ssrKey = req.path.length <= 200 ? req.path : null;
  const ssrHit = ssrKey ? ssrCache.get(ssrKey) : null;
  if (ssrHit && ssrHit.exp > Date.now()) {
    res.set("Content-Type", "text/html; charset=utf-8");
    res.set("Cache-Control", ssrHit.cc);
    return res.send(ssrHit.html);
  }

  let c = classifyRoute(req.path);

  let post = null;
  // Seeds window.__INITIAL_DATA__ (see lib/seoHead.js's renderIndex +
  // initialDataScript) for the handful of routes whose real content
  // otherwise depends on a client-side fetch after the shell paints — Google
  // hitting that fetch mid-render is what produced the confirmed soft-404 on
  // /dsa (Search Console: "Request failed (499)"). Always the anonymous/
  // free-tier view (a crawler never carries auth, and it's what a logged-out
  // human sees too) — never let building this be able to break the page:
  // every branch below is try/catch'd, falls through to `undefined` on any
  // failure, and the client's existing fetch-on-mount is the fallback,
  // completely unchanged.
  let initialData;
  if (c.kind === "public" && c.key === "dsaList") {
    try {
      const key = `dsa:free:`;
      initialData = { dsaList: await cached(key, 120000, () => buildDsaCatalogPayload({
        plan: "free", search: "", companies: [], difficulties: [], sort: "id", page: 1,
      })) };
    } catch (e) {
      console.warn("[seo] dsa initial-data fetch failed", redact(String(e && e.message)));
    }
  } else if (c.kind === "public" && c.key === "lldList") {
    try {
      const key = `lld:free:`;
      initialData = { lldList: await cached(key, 120000, () => buildLldCatalogPayload({
        plan: "free", search: "", companies: [], page: 1,
      })) };
    } catch (e) {
      console.warn("[seo] lld initial-data fetch failed", redact(String(e && e.message)));
    }
  } else if (c.kind === "public" && c.key === "hldList") {
    try {
      const key = `hld:free:`;
      initialData = { hldList: await cached(key, 120000, () => buildHldCatalogPayload({ plan: "free" })) };
    } catch (e) {
      console.warn("[seo] hld initial-data fetch failed", redact(String(e && e.message)));
    }
  }
  if (c.kind === "public" && c.key === "blogPost") {
    try {
      const { data } = await supabaseAdmin
        .from("blogs")
        .select(
          "slug,title,excerpt,cover_image_url,meta_title,meta_description,published_at,updated_at",
        )
        .eq("slug", c.slug)
        .eq("published", true)
        .maybeSingle();
      post = data || null;
    } catch (e) {
      console.warn("[seo] blog lookup failed", redact(String(e && e.message)));
    }
    if (!post) {
      // Unknown/unpublished slug (or the blogs table doesn't exist yet) →
      // 404 with noindex so Google drops it.
      res.status(404).send(
        renderIndex(INDEX_TEMPLATE, {
          classify: { kind: "noindex" },
          base: baseUrl(req),
          path: req.path,
        }),
      );
      return;
    }
  }

  let market;
  if (c.key === "market" || c.key === "marketRole") {
    market = await marketHead({ service: marketService, classify: c, enabled: marketEnabled(), sample: marketSample });
    if (market.noindex) c = { kind: "noindex" };
    if (market.status === 404) res.status(404);
  }

  const html = renderIndex(INDEX_TEMPLATE, {
    classify: c,
    base: baseUrl(req),
    path: req.path,
    post,
    initialData,
    market,
  });
  res.set("Content-Type", "text/html; charset=utf-8");
  // s-maxage was 300s — a shared/CDN cache could keep serving this shell for
  // up to 5 minutes after a deploy, and its <script> tags reference the
  // PREVIOUS build's content-hashed chunk filenames, which Vite doesn't keep
  // around once superseded. A tab that loads (or a crawler that's served)
  // one of those stale shells 404s on its first lazy-route navigation —
  // exactly the "Something broke" report this comment is fixing. 30s keeps
  // most of the shared-cache benefit while shrinking that window to
  // something a real deploy essentially never lands inside twice in a row;
  // ErrorBoundary.jsx's chunk-error auto-reload is the remaining backstop.
  const cacheControl =
    c.kind === "public" ? "public, max-age=0, s-maxage=30, stale-while-revalidate=30" : "no-store";
  res.set("Cache-Control", cacheControl);
  // Only cache real, indexable public pages (bounded; unknown paths never grow it).
  if (ssrKey && c.kind === "public") {
    if (ssrCache.size >= SSR_MAX) {
      const k = ssrCache.keys().next().value;
      if (k !== undefined) ssrCache.delete(k);
    }
    ssrCache.set(ssrKey, { html, cc: cacheControl, exp: Date.now() + SSR_TTL_MS });
  }
  res.send(html);
});

// ── Final error handler (multer errors, body-parser errors, etc.) ──
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error("[error]", redact((err && (err.stack || err.message)) || String(err)));
  if (res.headersSent) return;
  const { status, body } = errorResponse(err);
  res.status(status).json(body);
});

// ── Referral request expiry sweep ───────────────────────────────
// Flip open requests whose expires_at has passed to 'expired'. Runs daily at
// 03:15 server time, plus once ~10s after boot so a long-down server catches
// up. No-op (logged once) without a service-role key.
async function sweepExpiredReferrals() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const { data, error } = await supabaseAdmin
      .from("referral_requests")
      .update({ status: "expired" })
      .eq("status", "open")
      .lt("expires_at", new Date().toISOString())
      .select("id");
    if (error) {
      console.error(
        "[referrals] expiry sweep failed",
        redact(error.message || String(error)),
      );
      return;
    }
    console.log("[referrals] expiry sweep:", data?.length ?? 0, "expired");
  } catch (e) {
    console.error(
      "[referrals] expiry sweep threw",
      redact((e && e.message) || String(e)),
    );
  }
}

if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  cron.schedule("15 3 * * *", sweepExpiredReferrals);
  const bootSweep = setTimeout(sweepExpiredReferrals, 10_000);
  if (typeof bootSweep.unref === "function") bootSweep.unref();
} else {
  console.warn(
    "[referrals] expiry sweep disabled (no SUPABASE_SERVICE_ROLE_KEY)",
  );
}

// AutoApply refunds. Owner policy: a bought batch is never refunded automatically (sql/45). The cron only pays
// back payment-safety refunds (late payment after cancel, monthly-cap overflow / coupon gone at capture) and
// admin-approved ones (POST /api/autoapply/admin/batches/:id/refund); any other refund_due batch is put back to
// work. Its pre-pass keeps unfulfilled batches alive: expires_at is pushed forward while credits are left.
// Every 15 min.
if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  if (!razorpay.isEnabled()) console.warn("[autoapply] Razorpay keys not set: paid refunds wait, zero-amount batches still processed");
  cron.schedule("*/15 * * * *", () => runAutoApplyRefunds(), { timezone: "Asia/Kolkata" });
  // needs-you: expire items of final batches; at most ONE "a few details needed" push per batch once it is ready
  cron.schedule("2-59/5 * * * *", () => runWalletFundsNotices().then((r) => { if (r && r.sent) console.log("[autoapply] wallet-empty notices", JSON.stringify(r)); }), { timezone: "Asia/Kolkata" });
  cron.schedule("7,22,37,52 * * * *", () => runNeedsYouJobs().then((r) => { if (r && r.notified && r.notified.sent) console.log("[autoapply] needs-you", JSON.stringify(r)); }), { timezone: "Asia/Kolkata" });
} else {
  console.warn("[autoapply] refunds cron disabled (no SUPABASE_SERVICE_ROLE_KEY)");
}

// AutoApply pending orders: pending_payment older than 24 h -> 'cancelled' (a payment that still lands is
// auto-refunded by markBatchPaid). Hourly.
if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  cron.schedule("10 * * * *", () => runExpirePendingOrders().then((r) => { if (r.expired) console.log("[autoapply] pending orders expired", r); }, (e) => console.error("[autoapply] pending expiry failed:", (e && e.message) || e)), { timezone: "Asia/Kolkata" });
}

// AutoApply proof retention: aa-proof screenshots older than 30 days are deleted and aa_tasks.proof_path nulled.
// Daily 04:10 IST. Task retention (sql/47) at 04:20 IST: finished batches' not-applied task rows older than 30 days
// are deleted (counts kept in aa_batches.final_counts) and applied rows lose their heavy fields
// (evidence / confirmation_text / reason_detail / artifacts_prefix), in short batched calls.
if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  cron.schedule("10 4 * * *", () => cleanupOldProofs({ db: supabaseAdmin }).then((r) => console.log("[autoapply] proof retention", r)), { timezone: "Asia/Kolkata" });
  cron.schedule("20 4 * * *", () => cleanupOldTasks({ db: supabaseAdmin }).then((r) => console.log("[autoapply] task retention", r)), { timezone: "Asia/Kolkata" });
}

// AutoApply mail (mail lives in Vloombox and is forwarded to the user's verified email; see docs/autoapply-contract.md).
// Daily cleanup deletes expired rows from the mail db (it also keeps a free Supabase mail project from
// pausing); the daily alert sends ONE short email per user with new important mail (Resend free tier: max
// 100 sends per run, leftovers go to the next run).
if (process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.AUTOAPPLY_ENABLED === "1") {
  cron.schedule("40 3 * * *", () => runMailCleanup().then((r) => console.log("[autoapply] mail cleanup", r), (e) => console.error("[autoapply] mail cleanup failed:", (e && e.message) || e)), { timezone: "Asia/Kolkata" });
  cron.schedule("4-59/5 * * * *", () => runMailReader({ baseUrl: APP_BASE_URL }).then((r) => { if (r.read || r.failed) console.log("[autoapply] mail reader", JSON.stringify(r)); }, (e) => console.error("[autoapply] mail reader failed:", (e && e.message) || e)), { timezone: "Asia/Kolkata" });
  cron.schedule("0 19 * * *", () => runDailyMailAlerts({ baseUrl: APP_BASE_URL }).then((r) => console.log("[autoapply] daily mail alerts", r), (e) => console.error("[autoapply] daily mail alerts failed:", (e && e.message) || e)), { timezone: "Asia/Kolkata" });
  // Interview reminders: push 24 h and 1 h before each aa_interviews.starts_at (claimed per row, never sent twice).
  cron.schedule("*/5 * * * *", () => runInterviewReminders().then((r) => { if (r.sent || r.skipped) console.log("[autoapply] interview reminders", r); }, (e) => console.error("[autoapply] interview reminders failed:", (e && e.message) || e)), { timezone: "Asia/Kolkata" });
} else {
  console.warn("[autoapply] mail cleanup + alert crons disabled (AUTOAPPLY_ENABLED!=1 or no SUPABASE_SERVICE_ROLE_KEY)");
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, "0.0.0.0", () => {
  if (process.env.PORT) {
    console.log(`Server listening on port ${PORT}`);
  } else {
    console.log(`Resume optimizer running at http://localhost:${PORT}`);
  }
  console.log(`Reading baseline resume from: ${SOURCE_DIR}`);
  jobsSection.start();
  if (marketEnabled()) {
    // the market answers are ready before the first visitor asks, and stay fresh
    const warm = () => marketService.warm().catch((e) => console.warn("[market] warm-up failed", redact(String(e && e.message))));
    warm();
    setInterval(warm, 10 * 60_000).unref();
  }
});

