/**
 * On-demand worker broker — POST /api/internal/worker/*.
 * Contract: AutoJobApplier cloud_hunter/saas/deploy/WORKER_CONTRACT.md (table sql/41_worker_launches.sql).
 *
 * The Vast worker is untrusted: it never sees the service-role key or AA_VAULT_KEY. It bootstraps once with a
 * one-time token (from its launch env) and gets its DB DSNs + a bearer worker token; every later call is
 * authenticated with that bearer token and scoped to tasks the worker has claimed.
 *
 *   POST /bootstrap      {launch_id, token}                -> {db_url, mail_db_url, worker_token, worker_id, expires_at}
 *   POST /claim-token    {task_id}                         -> {claim_token}            (right after the worker's claim)
 *   POST /claim-release  {task_id, claim_token}            -> {ok: true}               (after the result is written)
 *   POST /task-user      {task_id, claim_token}            -> {profile|null, answers, labels}
 *   POST /task-answers   {task_id, claim_token}            -> {rows: [{question_key, label, type, answer, source, confidence}]}
 *   POST /task-assets    {task_id, claim_token}            -> {resume: {url, filename}|null, proof: {path, upload_url, token}}
 *   POST /portal-secret  {task_id, claim_token}            -> {login_email, password} | {none: true}
 *   POST /portal-account {task_id, login_email, password, status?, claim_token?} -> {ok: true}
 *   POST /otp            {task_id, claim_token, since}     -> {mails: [...]}           (the task user's unconsumed mail)
 *   POST /otp-consume    {task_id, claim_token, mail_id}   -> {consumed: bool}
 *   POST /heartbeat      {idle, active, reason?, detail?}  -> {ok: true, stop}
 *
 * Claim token (audit H3): the worker's DB login can UPDATE aa_tasks.claimed_by / lease_until, so "claimed_by matches"
 * alone does not prove the claim. The broker issues one random token per claim (only its sha256 is stored, in
 * aa_task_claim_tokens, bound to task_id + worker_id + claimed_by + claimed_at) and refuses to issue one while another
 * worker holds a live token for that task (unless aa-control already ended that worker's box). Every per-task secret / PII endpoint requires it (constant-time compare)
 * plus a live lease. AA_BROKER_LEGACY_CLAIMS=1 lets the OLD worker (no token) keep using /task-assets,
 * /portal-secret and /portal-account during the rollout; a token that IS sent is always verified.
 * Per-user data (audit H2): profile / answers / needs-you labels and OTP mail are served here, scoped to the claimed
 * task's user, so the worker's DB login needs no SELECT on aa_profiles / aa_answers / aa_mail_events. The answer
 * seeds (the user's recent confident aa_task_answers rows, P3-18) come from /task-answers, so it needs no SELECT on
 * aa_task_answers either (INSERT only, for the "Your answers" rows it writes).
 *
 * No session auth, own body parser (16 KB), own rate limits (per IP, and per launch after auth). Every call is
 * logged as one JSON line WITHOUT tokens, DSNs, passwords or signed URLs. Errors: {error: {code, message}}.
 */
import crypto from "node:crypto";
import express from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";

import { supabaseAdmin } from "../lib/supabaseAdmin.js";
import { mailDb as realMailDb } from "../lib/autoapply/mailDb.js";
import { encryptSecret as realEncrypt, decryptSecret as realDecrypt } from "../lib/autoapply/vault.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
const HOST_RE = /^[a-z0-9.-]{1,253}$/i;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
export const IN_FLIGHT = ["claimed", "running", "waiting_code", "submitting"];
export const BOOTSTRAP_WINDOW_MS = 20 * 60 * 1000;
const RESUME_BUCKET = "aa-resumes";
const PROOF_BUCKET = "aa-proof";
const RESUME_URL_TTL_S = 30 * 60;
const PORTAL_STATUSES = ["active", "pending_verify", "locked", "user_supplied"];
// launches the bearer token is accepted for: 'stopping' too, so the worker can see stop=true on its heartbeat and
// finish its in-flight tasks (proof upload, portal secret) during the drain.
const AUTH_STATUSES = ["running", "stopping"];
// aa-control writes these after it destroyed the box (the worker's DB login cannot write aa_worker_launches): its
// bearer token no longer works, so a claim token it left behind protects nothing
const DEAD_STATUSES = ["stopped", "failed"];
// reasons a worker may report on /heartbeat (stored in aa_worker_launches.boot_failed_reason)
const BOOT_REASONS = ["db_unreachable"];
const CLAIM_TABLE = "aa_task_claim_tokens";
// a claim token is issued only this soon after aa_tasks.claimed_at, and only while the task is still 'claimed'
export const CLAIM_TOKEN_WINDOW_MS = 5 * 60 * 1000;
// another worker's token counts as live (blocks a new one for the same task) until it is released or unused this
// long; longer than the worker's hard per-task limit (AA_JOB_TIMEOUT_MIN, 15 min) so a running task is never stolen
export const CLAIM_TOKEN_IDLE_MS = 25 * 60 * 1000;
const CLAIM_TOUCH_MS = 60 * 1000;            // last_used_at is refreshed at most once a minute
const PROFILE_COLS = "user_id, profile, prefs, resume_path, email_mode, apply_alias, contact_email, onboarding_done, review_before_apply, consent_at";
const MAIL_COLS = "id, alias, sender, subject, codes, links, is_human, text_excerpt, received_at, consumed_by_task, category";
const MAIL_LOOKBACK_MS = 3 * 24 * 3600 * 1000; // /otp `since` may not reach further back than this
// /task-answers: the seed rule of the worker (AutoJobApplier saas/worker/child.py SEED_*), fixed here, not chosen by
// the worker: the user's answers from the model / knowledge / rules, confidence >= 0.8, last 60 days, newest per
// question_key, at most 400 keys. Only the columns the seed uses (no task_id / batch_id / options).
const SEED_SOURCES = ["llm", "knowledge", "rules"];
const SEED_MIN_CONF = 0.8;
const SEED_DAYS = 60;
export const SEED_MAX = 400;
const SEED_SCAN = 2000;                         // newest rows scanned before de-duplicating by question_key
const SEED_COLS = "question_key, label, type, answer, source, confidence, created_at";

class BrokerError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}
const unauthorized = () => new BrokerError(401, "unauthorized", "Not authorized.");
const bad = (m) => new BrokerError(400, "invalid_input", m);
const forbidden = () => new BrokerError(403, "forbidden", "This task is not claimed by this worker.");
const badClaim = () => new BrokerError(403, "bad_claim_token", "Missing or invalid claim token.");

export const sha256Hex = (s) => crypto.createHash("sha256").update(String(s), "utf8").digest("hex");

/** Constant-time compare of two sha256 hex digests. */
export function hashEquals(aHex, bHex) {
  const a = Buffer.from(String(aHex || ""), "hex");
  const b = Buffer.from(String(bHex || ""), "hex");
  if (a.length !== 32 || b.length !== 32) {
    crypto.timingSafeEqual(Buffer.alloc(32), Buffer.alloc(32)); // keep timing flat
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function loadBrokerKey(b64) {
  const key = Buffer.from(String(b64 || "").trim(), "base64");
  if (key.length !== 32) {
    const e = new Error("AA_BROKER_KEY must be base64 of exactly 32 bytes.");
    e.code = "broker_unconfigured";
    throw e;
  }
  return key;
}

/** 'v1:' + base64(iv12 || ciphertext || tag16), AES-256-GCM, AAD = launch id (utf-8). */
export function encryptDsn(plaintext, launchId, key, iv = crypto.randomBytes(12)) {
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(String(launchId), "utf8"));
  const ct = Buffer.concat([c.update(String(plaintext), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, ct, c.getAuthTag()]).toString("base64");
}

export function decryptDsn(blob, launchId, key) {
  const s = String(blob || "");
  if (!s.startsWith("v1:")) throw Object.assign(new Error("unknown dsn format"), { code: "decrypt_failed" });
  const raw = Buffer.from(s.slice(3), "base64");
  if (raw.length < 12 + 16 + 1) throw Object.assign(new Error("dsn too short"), { code: "decrypt_failed" });
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAAD(Buffer.from(String(launchId), "utf8"));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8");
  } catch {
    throw Object.assign(new Error("dsn decrypt failed"), { code: "decrypt_failed" });
  }
}

const newToken = () => crypto.randomBytes(32).toString("base64url");

/**
 * @param {object} deps  db (service-role client), env, now(), log(line), limits {ipPerMin, bootstrapPer10Min,
 *                       launchPerMin}, vault {encryptSecret, decryptSecret}
 */
export function createWorkerBroker(deps = {}) {
  const db = deps.db || supabaseAdmin;
  const mailDb = deps.mailDb || (deps.db ? deps.db : realMailDb);
  const env = deps.env || process.env;
  const now = deps.now || (() => new Date());
  const log = deps.log || ((line) => console.log(line));
  const encryptSecret = (deps.vault && deps.vault.encryptSecret) || realEncrypt;
  const decryptSecret = (deps.vault && deps.vault.decryptSecret) || realDecrypt;
  const limits = { ipPerMin: 240, bootstrapPer10Min: 10, launchPerMin: 300, ...(deps.limits || {}) };

  const router = express.Router();
  const limitMsg = { error: { code: "rate_limited", message: "Too many requests." } };
  const ipKey = (req) => `ip:${ipKeyGenerator(req.ip || "")}`;
  const ipLimiter = rateLimit({ windowMs: 60_000, max: limits.ipPerMin, keyGenerator: ipKey, standardHeaders: true, legacyHeaders: false, message: limitMsg });
  const bootstrapLimiter = rateLimit({ windowMs: 10 * 60_000, max: limits.bootstrapPer10Min, keyGenerator: ipKey, standardHeaders: true, legacyHeaders: false, message: limitMsg });
  const launchLimiter = rateLimit({
    windowMs: 60_000,
    max: limits.launchPerMin,
    keyGenerator: (req) => `launch:${req.launch.id}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { keyGeneratorIpFallback: false },
    message: limitMsg,
  });

  router.use((req, res, next) => {
    req._t0 = Date.now();
    res.set("Cache-Control", "no-store");
    res.on("finish", () => {
      const line = {
        at: "worker-broker",
        route: req.path,
        status: res.statusCode,
        ip: req.ip,
        ms: Date.now() - req._t0,
      };
      if (req.launch) Object.assign(line, { launch: req.launch.id, worker: req.launch.worker_id });
      else if (req.body && typeof req.body.launch_id === "string" && UUID_RE.test(req.body.launch_id)) line.launch = req.body.launch_id;
      if (req.body && typeof req.body.task_id === "string" && UUID_RE.test(req.body.task_id)) line.task = req.body.task_id;
      if (req._note) line.note = req._note;
      try { log(JSON.stringify(line)); } catch {}
    });
    next();
  });
  router.use(ipLimiter);
  router.use(express.json({ limit: "16kb", type: () => true }));
  router.use((req, _res, next) => {
    if (req.method !== "POST") return next(new BrokerError(405, "method_not_allowed", "POST only."));
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return next(bad("JSON object body required."));
    next();
  });

  const wrap = (fn) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      next(err);
    }
  };

  // ── bootstrap ────────────────────────────────────────────────────────────
  router.post(
    "/bootstrap",
    bootstrapLimiter,
    wrap(async (req, res) => {
      const { launch_id, token } = req.body;
      if (typeof launch_id !== "string" || !UUID_RE.test(launch_id) || typeof token !== "string" || !TOKEN_RE.test(token)) {
        req._note = "bad_input";
        throw unauthorized();
      }
      const key = loadBrokerKey(env.AA_BROKER_KEY);
      const { data: launch, error } = await db.from("aa_worker_launches").select("*").eq("id", launch_id).maybeSingle();
      if (error) throw error;
      const t = now();
      const hashOk = hashEquals(sha256Hex(token), launch ? launch.bootstrap_hash : "");
      const fail = (note) => {
        req._note = note;
        return unauthorized();
      };
      if (!launch) throw fail("unknown_launch");
      if (!hashOk) throw fail("hash_mismatch");
      if (launch.bootstrap_used_at) throw fail("already_used");
      if (launch.status !== "starting") throw fail(`status_${launch.status}`);
      if (t.getTime() - Date.parse(launch.created_at) > BOOTSTRAP_WINDOW_MS) throw fail("window_passed");
      if (launch.expires_at && Date.parse(launch.expires_at) <= t.getTime()) throw fail("expired");

      // decrypt before burning the token: a broken row must not consume the one-time bootstrap
      const dbUrl = decryptDsn(launch.db_dsn_enc, launch.id, key);
      const mailUrl = decryptDsn(launch.mail_dsn_enc, launch.id, key);

      const workerToken = newToken();
      const { data: won, error: uErr } = await db
        .from("aa_worker_launches")
        .update({ bootstrap_used_at: t.toISOString(), status: "running", worker_token_hash: sha256Hex(workerToken) })
        .eq("id", launch.id)
        .eq("status", "starting")
        .is("bootstrap_used_at", null)
        .select("id, worker_id, expires_at");
      if (uErr) throw uErr;
      if (!won || !won[0]) throw fail("race_lost");
      req._note = "bootstrapped";
      res.json({ db_url: dbUrl, mail_db_url: mailUrl, worker_token: workerToken, worker_id: won[0].worker_id, expires_at: won[0].expires_at });
    }),
  );

  // ── bearer auth for everything else ──────────────────────────────────────
  async function authCheck(req) {
    const m = /^Bearer ([A-Za-z0-9_-]{20,128})$/.exec(String(req.get("authorization") || ""));
    if (!m) {
      req._note = "no_bearer";
      throw unauthorized();
    }
    const hash = sha256Hex(m[1]);
    const { data: rows, error } = await db
      .from("aa_worker_launches")
      .select("id, worker_id, status, expires_at, bootstrap_used_at, worker_token_hash")
      .eq("worker_token_hash", hash)
      .limit(2);
    if (error) throw error;
    const launch = rows && rows.length === 1 ? rows[0] : null;
    if (!launch || !hashEquals(hash, launch.worker_token_hash) || !launch.bootstrap_used_at) {
      req._note = "bad_token";
      throw unauthorized();
    }
    if (!AUTH_STATUSES.includes(launch.status) || Date.parse(launch.expires_at) <= now().getTime()) {
      req._note = `launch_${launch.status}`;
      throw unauthorized();
    }
    req.launch = launch;
  }
  const authed = [
    (req, _res, next) => authCheck(req).then(() => next(), next),
    (req, res, next) => launchLimiter(req, res, next),
  ];

  /**
   * The task, only if this worker has claimed it and it is in flight.
   * claimed_by is "<worker_id>-<slot>"; we match that segment EXACTLY (a plain
   * startsWith let worker "vast-ab" read tasks claimed by "vast-abc-1").
   * opts.requireLease additionally demands a live lease (lease_until > now()):
   * used for the endpoints that release secrets/upload URLs.
   *
   * claimed_by / lease_until are writable by the worker's DB login, so this alone
   * does not prove the claim: the endpoints that release secrets / PII also call
   * requireClaim (the per-claim token, audit H3).
   */
  async function claimedTask(req, opts = {}) {
    const taskId = req.body.task_id;
    if (typeof taskId !== "string" || !UUID_RE.test(taskId)) throw bad("task_id must be a uuid.");
    const { data: task, error } = await db
      .from("aa_tasks")
      .select("id, user_id, tenant_host, status, claimed_by, claimed_at, lease_until")
      .eq("id", taskId)
      .maybeSingle();
    if (error) throw error;
    const workerId = String(req.launch.worker_id || "");
    const claimedBy = String((task && task.claimed_by) || "");
    const exact = !!workerId && (claimedBy === workerId || (claimedBy.startsWith(`${workerId}-`) && /^\d+$/.test(claimedBy.slice(workerId.length + 1))));
    const leaseLive = !opts.requireLease || (task && task.lease_until && Date.parse(task.lease_until) > now().getTime());
    if (!task || !exact || !leaseLive || !IN_FLIGHT.includes(task.status)) {
      req._note = "not_claimed";
      throw forbidden();
    }
    return task;
  }

  const sameInstant = (a, b) => {
    if (!a || !b) return false;
    const x = Date.parse(a);
    const y = Date.parse(b);
    return Number.isFinite(x) && x === y;
  };

  /**
   * The per-claim token (audit H3): sha256 equal (constant time) to the stored hash, issued to THIS worker, for THIS
   * claim of the task (claimed_by + claimed_at unchanged since issue) and not released. claimedTask(requireLease)
   * must already have passed. opts.optional: a missing token is accepted when AA_BROKER_LEGACY_CLAIMS=1 (rollout).
   */
  async function requireClaim(req, task, opts = {}) {
    const tok = req.body.claim_token;
    if (tok === undefined || tok === null || tok === "") {
      if (opts.optional && env.AA_BROKER_LEGACY_CLAIMS === "1") {
        req._note = "legacy_no_claim_token";
        return null;
      }
      req._note = "no_claim_token";
      throw badClaim();
    }
    const given = typeof tok === "string" && TOKEN_RE.test(tok) ? sha256Hex(tok) : "";
    const { data: row, error } = await db
      .from(CLAIM_TABLE)
      .select("task_id, token_hash, worker_id, claimed_by, claimed_at, last_used_at, released_at")
      .eq("task_id", task.id)
      .maybeSingle();
    if (error) throw error;
    const hashOk = hashEquals(given, row ? row.token_hash : "");
    if (
      !row || !given || !hashOk || row.released_at ||
      row.worker_id !== String(req.launch.worker_id || "") ||
      row.claimed_by !== task.claimed_by || !sameInstant(row.claimed_at, task.claimed_at)
    ) {
      req._note = "bad_claim_token";
      throw badClaim();
    }
    const t = now();
    if (!row.last_used_at || t.getTime() - Date.parse(row.last_used_at) > CLAIM_TOUCH_MS) {
      const { error: tErr } = await db.from(CLAIM_TABLE).update({ last_used_at: t.toISOString() }).eq("task_id", task.id).eq("token_hash", row.token_hash);
      if (tErr) throw tErr;
    }
    return row;
  }

  const tenantOf = (task) => {
    const host = String(task.tenant_host || "").trim().toLowerCase();
    if (!host || !HOST_RE.test(host)) throw new BrokerError(409, "no_tenant", "Task has no tenant host.");
    return host;
  };

  /** aa-control ended this box. Unknown worker or a failed read -> false: the lock then stands until it is idle. */
  async function boxIsDead(workerId) {
    const { data, error } = await db.from("aa_worker_launches").select("status").eq("worker_id", workerId).maybeSingle();
    return !error && !!data && DEAD_STATUSES.includes(data.status);
  }

  router.post(
    "/claim-token",
    ...authed,
    wrap(async (req, res) => {
      const task = await claimedTask(req, { requireLease: true });
      const t = now();
      const claimedAt = Date.parse(task.claimed_at || "");
      if (task.status !== "claimed" || !Number.isFinite(claimedAt) || t.getTime() - claimedAt > CLAIM_TOKEN_WINDOW_MS || claimedAt - t.getTime() > 60_000) {
        req._note = "claim_not_fresh";
        throw forbidden();
      }
      const { data: prev, error } = await db.from(CLAIM_TABLE).select("worker_id, issued_at, last_used_at, released_at").eq("task_id", task.id).maybeSingle();
      if (error) throw error;
      const workerId = String(req.launch.worker_id);
      if (prev && !prev.released_at && prev.worker_id !== workerId) {
        const lastUse = Math.max(Date.parse(prev.last_used_at || "") || 0, Date.parse(prev.issued_at || "") || 0);
        if (t.getTime() - lastUse < CLAIM_TOKEN_IDLE_MS && !(await boxIsDead(prev.worker_id))) {
          // another box holds a live token for this task: a re-claim of an in-flight task through the DB login
          req._note = "claim_held";
          throw new BrokerError(409, "claim_held", "Another worker holds this task.");
        }
      }
      const claimToken = newToken();
      const row = {
        task_id: task.id,
        token_hash: sha256Hex(claimToken),
        worker_id: workerId,
        claimed_by: task.claimed_by,
        claimed_at: task.claimed_at,
        issued_at: t.toISOString(),
        last_used_at: t.toISOString(),
        released_at: null,
      };
      const { error: uErr } = await db.from(CLAIM_TABLE).upsert(row, { onConflict: "task_id" });
      if (uErr) throw uErr;
      req._note = "claim_token_issued";
      res.json({ claim_token: claimToken });
    }),
  );

  router.post(
    "/claim-release",
    ...authed,
    wrap(async (req, res) => {
      const taskId = req.body.task_id;
      const tok = req.body.claim_token;
      if (typeof taskId !== "string" || !UUID_RE.test(taskId)) throw bad("task_id must be a uuid.");
      const given = typeof tok === "string" && TOKEN_RE.test(tok) ? sha256Hex(tok) : "";
      const { data: row, error } = await db.from(CLAIM_TABLE).select("token_hash, worker_id, released_at").eq("task_id", taskId).maybeSingle();
      if (error) throw error;
      const hashOk = hashEquals(given, row ? row.token_hash : "");
      if (!row || !given || !hashOk || row.worker_id !== String(req.launch.worker_id || "")) {
        req._note = "bad_claim_token";
        throw badClaim();
      }
      if (!row.released_at) {
        const { error: uErr } = await db.from(CLAIM_TABLE).update({ released_at: now().toISOString() }).eq("task_id", taskId).eq("token_hash", row.token_hash);
        if (uErr) throw uErr;
      }
      res.json({ ok: true });
    }),
  );

  router.post(
    "/task-user",
    ...authed,
    wrap(async (req, res) => {
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task);
      const { data: prof, error } = await db.from("aa_profiles").select(PROFILE_COLS).eq("user_id", task.user_id).maybeSingle();
      if (error) throw error;
      const { data: ans, error: aErr } = await db.from("aa_answers").select("question_key, answer").eq("user_id", task.user_id);
      if (aErr) throw aErr;
      const answers = {};
      for (const r of ans || []) if (r && typeof r.question_key === "string") answers[r.question_key] = r.answer;
      // {q.* key: question label} of the user's needs-you questions, newest first wins (child.load_user's DISTINCT ON)
      const { data: ny, error: nErr } = await db
        .from("aa_needs_you")
        .select("payload, created_at")
        .eq("user_id", task.user_id)
        .eq("kind", "question")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (nErr) throw nErr;
      const labels = {};
      for (const r of ny || []) {
        const p = (r && r.payload) || {};
        const k = typeof p.question_key === "string" ? p.question_key : "";
        const q = typeof p.question === "string" ? p.question : "";
        if (k && q && !(k in labels)) labels[k] = q;
      }
      res.json({ profile: prof || null, answers, labels });
    }),
  );

  router.post(
    "/task-answers",
    ...authed,
    wrap(async (req, res) => {
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task);
      const floor = new Date(now().getTime() - SEED_DAYS * 24 * 3600 * 1000).toISOString();
      const { data, error } = await db
        .from("aa_task_answers")
        .select(SEED_COLS)
        .eq("user_id", task.user_id)
        .in("source", SEED_SOURCES)
        .gte("confidence", SEED_MIN_CONF)
        .gte("created_at", floor)
        .order("created_at", { ascending: false })
        .limit(SEED_SCAN);
      if (error) throw error;
      // newest row per question_key wins (child.py SEED_SQL's DISTINCT ON), at most SEED_MAX keys
      const seen = new Set();
      const rows = [];
      for (const r of data || []) {
        const k = r && typeof r.question_key === "string" ? r.question_key : "";
        if (!k || seen.has(k)) continue;
        seen.add(k);
        rows.push({ question_key: k, label: r.label, type: r.type, answer: r.answer, source: r.source, confidence: r.confidence });
        if (rows.length >= SEED_MAX) break;
      }
      req._note = `rows=${rows.length}`;
      res.json({ rows });
    }),
  );

  router.post(
    "/otp",
    ...authed,
    wrap(async (req, res) => {
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task);
      const since = Date.parse(typeof req.body.since === "string" ? req.body.since : "");
      if (!Number.isFinite(since)) throw bad("since must be an ISO time.");
      const floor = now().getTime() - MAIL_LOOKBACK_MS;
      // only sender-authenticated mail (auth_ok, SPF / DKIM / DMARC) of THIS task's user, not yet consumed
      const { data, error } = await mailDb
        .from("aa_mail_events")
        .select(MAIL_COLS)
        .eq("user_id", task.user_id)
        .gt("received_at", new Date(Math.max(since, floor)).toISOString())
        .is("consumed_by_task", null)
        .eq("auth_ok", true)
        .order("received_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      req._note = `mails=${(data || []).length}`;
      res.json({ mails: data || [] });
    }),
  );

  router.post(
    "/otp-consume",
    ...authed,
    wrap(async (req, res) => {
      const mailId = req.body.mail_id;
      if (!(Number.isSafeInteger(mailId) && mailId > 0) && !(typeof mailId === "string" && (UUID_RE.test(mailId) || /^\d{1,18}$/.test(mailId)))) {
        throw bad("mail_id is invalid.");
      }
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task);
      const { data, error } = await mailDb
        .from("aa_mail_events")
        .update({ consumed_by_task: task.id })
        .eq("id", mailId)
        .eq("user_id", task.user_id)
        .is("consumed_by_task", null)
        .select("id");
      if (error) throw error;
      res.json({ consumed: !!(data && data.length === 1) });
    }),
  );

  router.post(
    "/task-assets",
    ...authed,
    wrap(async (req, res) => {
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task, { optional: true });
      const { data: prof, error } = await db.from("aa_profiles").select("resume_path").eq("user_id", task.user_id).maybeSingle();
      if (error) throw error;
      let resume = null;
      const rp = String((prof && prof.resume_path) || "");
      if (rp && rp.startsWith(`${task.user_id}/`) && !rp.includes("..")) {
        const { data: s, error: sErr } = await db.storage.from(RESUME_BUCKET).createSignedUrl(rp, RESUME_URL_TTL_S);
        if (sErr) throw sErr;
        if (s && s.signedUrl) resume = { url: s.signedUrl, filename: rp.split("/").pop() };
      }
      const proofPath = `${task.user_id}/${task.id}.jpg`;
      const { data: up, error: uErr } = await db.storage.from(PROOF_BUCKET).createSignedUploadUrl(proofPath, { upsert: true });
      if (uErr) throw uErr;
      if (!up || !up.signedUrl) throw new Error("signed upload url missing");
      res.json({ resume, proof: { path: proofPath, upload_url: up.signedUrl, token: up.token } });
    }),
  );

  router.post(
    "/portal-secret",
    ...authed,
    wrap(async (req, res) => {
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task, { optional: true });
      const host = tenantOf(task);
      const { data: acct, error } = await db
        .from("aa_portal_accounts")
        .select("login_email, secret_ciphertext")
        .eq("user_id", task.user_id)
        .eq("tenant_host", host)
        .maybeSingle();
      if (error) throw error;
      if (!acct || !acct.secret_ciphertext) return res.json({ none: true });
      const password = decryptSecret(acct.secret_ciphertext, task.user_id, host);
      await db.from("aa_portal_accounts").update({ last_used_at: now().toISOString() }).eq("user_id", task.user_id).eq("tenant_host", host);
      res.json({ login_email: acct.login_email, password });
    }),
  );

  router.post(
    "/portal-account",
    ...authed,
    wrap(async (req, res) => {
      const { login_email, password, status } = req.body;
      if (typeof login_email !== "string" || login_email.length > 254 || !EMAIL_RE.test(login_email)) throw bad("login_email is invalid.");
      if (typeof password !== "string" || !password || password.length > 512) throw bad("password is invalid.");
      if (status !== undefined && !PORTAL_STATUSES.includes(status)) throw bad(`status must be one of ${PORTAL_STATUSES.join(", ")}.`);
      const task = await claimedTask(req, { requireLease: true });
      await requireClaim(req, task, { optional: true });
      const host = tenantOf(task);
      const row = {
        user_id: task.user_id,
        tenant_host: host,
        login_email,
        secret_ciphertext: encryptSecret(password, task.user_id, host),
        last_used_at: now().toISOString(),
      };
      if (status) row.status = status;
      const { error } = await db.from("aa_portal_accounts").upsert(row, { onConflict: "user_id,tenant_host" });
      if (error) throw error;
      res.json({ ok: true });
    }),
  );

  router.post(
    "/heartbeat",
    ...authed,
    wrap(async (req, res) => {
      const { idle, active } = req.body;
      if (typeof idle !== "boolean" || !Number.isInteger(active) || active < 0 || active > 1000) throw bad("idle (bool) and active (int) are required.");
      req._note = `idle=${idle} active=${active}`;
      // the box says why it is about to exit (worker supervisor, exit 78): aa-control reads boot_failed_reason to
      // exclude this Vast host (sql/57). First reason wins; detail is "<ErrorClass> host:port", never a secret.
      const { reason, detail } = req.body;
      if (reason !== undefined) {
        if (!BOOT_REASONS.includes(reason)) throw bad("unknown reason.");
        const d = typeof detail === "string" && /^[\w .:@/\-\[\]]{0,160}$/.test(detail) ? detail.trim() : "";
        const { error: rErr } = await db
          .from("aa_worker_launches")
          .update({ boot_failed_reason: d ? `${reason}: ${d}` : reason })
          .eq("id", req.launch.id)
          .is("boot_failed_reason", null);
        if (rErr) throw rErr;
        req._note += ` reason=${reason}`;
      }
      res.json({ ok: true, stop: req.launch.status === "stopping" });
    }),
  );

  router.use((req, _res, next) => next(new BrokerError(404, "not_found", "Unknown endpoint.")));

  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, _next) => {
    if (res.headersSent) return;
    if (err instanceof BrokerError) return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    if (err && (err.type === "entity.too.large" || err.status === 413)) return res.status(413).json({ error: { code: "too_large", message: "Body too large." } });
    if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: { code: "invalid_json", message: "Body is not valid JSON." } });
    if (err && (err.code === "broker_unconfigured" || err.code === "vault_unconfigured")) {
      req._note = err.code;
      return res.status(503).json({ error: { code: "unconfigured", message: "Broker is not configured." } });
    }
    if (err && err.code === "decrypt_failed") {
      req._note = "decrypt_failed";
      return res.status(500).json({ error: { code: "decrypt_failed", message: "Could not decrypt." } });
    }
    req._note = `internal: ${String((err && (err.code || err.name)) || "error").slice(0, 40)}`;
    console.error("[worker-broker] internal error on", req.path, (err && err.code) || "");
    res.status(500).json({ error: { code: "internal", message: "Something went wrong." } });
  });

  return router;
}
