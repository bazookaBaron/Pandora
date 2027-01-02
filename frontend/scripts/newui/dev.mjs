/**
 * The redesign on this machine with sample data only: no keys, no real database, nothing leaves the computer.
 *
 *   npm run dev:newui                     site on http://localhost:5199, its API on 5200
 *   npm run dev:newui -- --port 5299      another pair of ports
 *   SAMPLE_REAL=1 npm run dev:newui       adds made-up jobs at real companies, to look at the icons (these come from the internet)
 *
 * Real routers (jobs, cart, market, contacts, onboarding, Auto Apply) over made-up rows in memory.
 * Sign in with any e-mail and password (it is not checked), or use shot.py --in.
 * States for screenshots, kept until changed: /api/__dev?welcome=1 (a new account that has not answered the first questions), ?cart_ready=0 (Auto Apply not ready), ?balance=0, ?consent=0, ?cart=0 and ?leads=0 and
 * ?more=0 (no questions, answers, logins or mail), ?admin=0, ?plan=pro; the coupon SAMPLE100 adds money.
 * ?market=0 and ?jobs=0 (switched off), ?runs=running|paused|finished|failed|broke|asks|old (Auto Apply batches), ?setup=0 (not set up), ?slow=1500 (ms), ?fail=jobs|cart|market|leads (500), ?leads_used=9 (addresses opened today), ?reset=1.
 * ?plan=pro|max|yearly|late|stopped|ending|term (the signed-in user's plan), ?money=USD, ?selling=0 (subscriptions not set up), ?posts=0 (no blog posts). ?fail= takes any first word of an address: blog, geo, entitlements, subscriptions.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer } from "vite";
import { REQUIRED_QUESTIONS } from "../../lib/autoapply/profileGate.js";
import { createFakeDb } from "../../test/fixtures/fakeSupabase.mjs";
import { moreRows, sampleTitles } from "./aapages-sample.mjs";
import { autoApplyRows } from "./autoapply-sample.mjs";
import { manyJobs, slugify, writeJobsFile } from "../../test/fixtures/jobsFile.mjs";
import { POSTS } from "./blog-sample.mjs";
import { REAL } from "./real-companies.mjs";
import { priceInrPaise, priceUsdCents } from "../../config/tiers.js";

const at = process.argv.indexOf("--port");
const PORT = at > 0 ? Number(process.argv[at + 1]) : 5199;
const API = PORT + 1;
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DIR = path.join(tmpdir(), `vloombox-newui-${PORT}`);
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
const FILE = process.env.JOBS_SEARCH_FILE || path.join(DIR, "sample.sqlite");
// real routers read the environment; nothing of the owner's may come in
for (const k of Object.keys(process.env)) if (/SUPABASE|RAZORPAY|RESEND|TOKEN|SECRET|_KEY$/i.test(k)) delete process.env[k];
const env = Object.assign(process.env, {
  NODE_ENV: "development", PORT: String(API), JOBS_SEARCH_ENABLED: "1", JOBS_SEARCH_FILE: FILE, JOBS_SEARCH_DIR: path.join(DIR, "live"), APPLY_CART_ENABLED: "1", AUTOAPPLY_ENABLED: "1", ALL_ROLES_ENABLED: "1", ALL_ROLES_EMAILS: "",
  MARKET_ENABLED: "1", LEADS_ENABLED: "1", VITE_AUTOAPPLY: "1", VITE_MARKET: "1", VITE_SUPABASE_URL: `http://localhost:${API}/supa`, VITE_SUPABASE_PUBLISHABLE_KEY: "sample", SUPABASE_URL: `http://localhost:${API}/supa`, SUPABASE_SERVICE_ROLE_KEY: "sample",
});
const pad = (n) => String(n).padStart(2, "0");
const d = new Date();
if (!existsSync(FILE)) {
  const jobs = manyJobs(6000, { end: Math.floor(d / 1000) });
  jobs.forEach((j, i) => { if (!j.posted && i % 2) j.posted_before = j.first_seen - 35 * 86_400; }); // "30+ days ago"; the others: "Date not stated"
  if (process.env.SAMPLE_REAL === "1") jobs.unshift(...REAL.map((r, i) => ({ title: r.title, company: r.company, city: "Pune", country: "IN", field: "finance", mode: "hybrid", source: "greenhouse", url: r.url(i + 1), posted: Math.floor(d / 1000) + 60 - i })));
  writeJobsFile(FILE, jobs, { version: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}Z`, before: true });
}

// after the environment is set
const { jobsIndexFromEnv } = await import("../../lib/jobsIndex.js");
const { createJobsRouter } = await import("../../routes/jobs.js");
const { createCompanyIcons, createIconRouter } = await import("../../lib/companyIcons.js");
const { createCartRouter } = await import("../../routes/cart.js");
const { createMarketRouter } = await import("../../routes/market.js");
const { createMarketService } = await import("../../lib/market.js");
const { marketFixtureTables, memoryDb } = await import("../../lib/marketFixtures.js");
const { createLeadsRouter } = await import("../../routes/leads.js");
const { createLeadsService } = await import("../../lib/leads.js");
const { createOnboardingRouter } = await import("../../routes/onboarding.js");
const { createTitlesRouter } = await import("../../routes/titles.js");
const { createAutoApplyRouter } = await import("../../routes/autoapply.js");

const ME = "11111111-1111-4111-8111-111111111111";
const USER = { id: ME, aud: "authenticated", role: "authenticated", email: "asha@example.test", app_metadata: {}, user_metadata: { full_name: "Asha Example" }, created_at: "2026-01-05T10:00:00Z" };
const PROFILE = { id: ME, email: USER.email, full_name: "Asha Example", position: "Business Analyst", company: "Northfield Foods", years_of_experience: 4, country: "IN", avatar_url: null };
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

const start = () => ({ cart_ready: "1", balance: "150000", consent: "1", cart: "1", leads: "1", market: "1", jobs: "1", welcome: "0", slow: "0", runs: "", setup: "1", fail: "", more: "1", admin: "1", plan: "free", money: "INR", selling: "1", posts: "1" });
let state = start();
let db;
function fill() {
  const runs = autoApplyRows(state.runs, ME);
  const more = state.more === "0" ? {} : moreRows(ME, runs.aa_tasks);
  const extra = (t) => more[t] || [];
  env.AA_ADMIN_USER_IDS = state.admin === "1" ? ME : "none";
  db = createFakeDb({
    ...runs, ...Object.fromEntries(["aa_needs_you", "aa_task_answers", "aa_portal_accounts", "aa_interviews"].map((t) => [t, extra(t)])), aa_mail_events: [...(runs.aa_mail_events || []), ...extra("aa_mail_events")],
    aa_profiles: state.setup === "0" ? [] : [{ user_id: ME, consent_at: state.consent === "1" ? ago(20) : null, onboarding_done: true, resume_path: "sample.pdf", apply_alias: "asha.e", prefs: { apply_country: "IN" }, profile: { name: "Asha Example", phone: "+91 98765 43210", location: "Pune", education: [{ school: "Sample University" }] } }],
    aa_answers: state.setup === "0" ? [] : Object.keys(REQUIRED_QUESTIONS).map((question_key) => ({ user_id: ME, question_key, answer: question_key === "facts.currently_employed" ? "No" : "1" })).concat(extra("learned")),
    aa_wallets: [{ user_id: ME, balance_paise: Number(state.balance), held_paise: (runs.aa_tasks || []).filter((t) => t.lease_until).length * 3000 }],
    user_onboarding: state.welcome === "1" ? [] : [{ user_id: ME, goal: "apply", field_id: "finance", roles: ["Business Analyst"], years: "3-5", country: "IN", cities: ["Pune"], remote: true, step: 5, experience: "all", completed_at: ago(20), skipped_at: null }],
    aa_role_counts: ["Business Analyst", "Accountant", "Product Manager", "Software Engineer", "Data Analyst", "Recruiter"].flatMap((role, i) => ["IN", "US", "EU"].map((country, j) => ({ role, country, n: 900 - i * 120 + j * 300, updated_at: ago(0) }))),
    aa_health: [...extra("aa_health"), { component: "scheduler", status: "ok", last_seen: new Date(Date.now() + 3600_000).toISOString(), stats: { ...(state.cart_ready === "1" ? { cart_ready: 1 } : {}), interval_s: 300 } }],
  });
  db.rpc = async (name, a) => ({ data: RPC[name] ? RPC[name](a) : null, error: RPC[name] ? null : { code: "PGRST202", message: `no ${name}` } });
}

const { leadRpc } = await import("./leads.mjs");
const RPC = {
  // sql/72 and the top-up in short; the real functions have their own tests
  aa_wallet_start_batch_titles: (a) => {
    const wallet = db.rows("aa_wallets").find((w) => w.user_id === a.p_user);
    if (wallet.balance_paise < a.p_rate_product) return { ok: false, reason: "insufficient_balance", balance_paise: wallet.balance_paise, needed_paise: a.p_rate_product, shortfall_paise: a.p_rate_product - wallet.balance_paise };
    const id = randomUUID();
    db.rows("aa_batches").push({ id, user_id: a.p_user, status: "shortlisting", pack_kind: "product", pack_size: a.p_size, credits_total: a.p_size, credits_used: 0, rate_paise: a.p_rate_product, rate_service_paise: a.p_rate_service, window_days: a.p_window_days, must_companies: [], purchased_at: new Date().toISOString(), created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 30 * 864e5).toISOString() });
    return { ok: true, batch_id: id };
  },
  ...leadRpc(() => Number(state.leads_used) || 0),
  // the steps of sql/84 in short; the real function is tested in test/apply-cart.pg.mjs
  aa_wallet_start_batch_cart: (a) => {
    const wallet = db.rows("aa_wallets").find((w) => w.user_id === a.p_user);
    const same = db.rows("aa_batches").find((b) => b.cart_request === a.p_request);
    if (same) return { ok: true, already: true, batch_id: same.id, balance_paise: wallet.balance_paise };
    const rows = db.rows("apply_cart").filter((r) => a.p_keys.includes(r.key)); const need = rows.length * a.p_rate_product;
    if (!rows.length) return { ok: false, reason: "cart_empty" };
    if (wallet.balance_paise < need) return { ok: false, reason: "insufficient_balance", balance_paise: wallet.balance_paise, needed_paise: need, shortfall_paise: need - wallet.balance_paise };
    const id = randomUUID();
    db.rows("aa_batches").push({ id, user_id: a.p_user, status: "shortlisting", pack_size: rows.length, credits_total: rows.length, credits_used: 0, rate_paise: a.p_rate_product, rate_service_paise: a.p_rate_service, cart_request: a.p_request, purchased_at: new Date().toISOString(), created_at: new Date().toISOString() });
    for (const { added_at: _t, ...r } of rows) db.rows("aa_batch_jobs").push({ ...r, batch_id: id, state: "new", reason: null, job_key: null });
    db.tables.apply_cart = db.rows("apply_cart").filter((r) => !rows.includes(r));
    return { ok: true, batch_id: id, balance_paise: wallet.balance_paise, jobs: rows.length };
  },
};
fill();
const live = new Proxy({}, { get: (_t, k) => (typeof db[k] === "function" ? db[k].bind(db) : db[k]) }); // the same object after a reset

const signed = (req) => /^Bearer .+\.sample$/.test(req.headers.authorization || "");
const requireAuth = (req, res, next) => { if (!signed(req)) return res.status(401).json({ error: "auth required" }); req.user = USER; req.authToken = "sample"; next(); };
const optionalAuth = (req, _res, next) => { req.user = signed(req) ? USER : null; next(); };

const app = express();
let used = Date.now(); // for the stop at the end of this file
app.use((_q, _s, next) => { used = Date.now(); next(); });
app.use((req, res, next) => { res.set({ "Access-Control-Allow-Origin": req.headers.origin || "*", "Access-Control-Allow-Headers": "*, authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer, accept-profile, content-profile", "Access-Control-Allow-Methods": "*" }); return req.method === "OPTIONS" ? res.sendStatus(204) : next(); });
app.use(express.json({ limit: "5mb" }));
app.get("/api/__dev", (req, res) => { if (req.query.reset) { state = start(); recent = false; } Object.assign(state, req.query); if (req.query.reset || req.query.welcome || req.query.balance || req.query.cart_ready || req.query.consent || req.query.runs !== undefined || req.query.setup || req.query.more || req.query.admin) { const cart = db.tables.apply_cart; fill(); if (cart && !req.query.reset) db.tables.apply_cart = cart; } res.json(state); });
app.use("/api", (req, res, next) => {
  const part = req.path.split("/")[1];
  const go = () => (state[part] === "0" ? res.status(404).json({ error: { code: "not_enabled", message: "This is not available yet." } }) : state.fail === part ? res.status(500).json({ error: { code: "failed", message: "This did not load. Try again." } }) : next());
  return Number(state.slow) ? setTimeout(go, Number(state.slow)) : go();
});

const HIGH = { all: 1e6, search: 1e6, facets: 1e6, suggest: 1e6, job: 1e6, write: 1e6, read: 1e6, start: 1e6 };
const index = jobsIndexFromEnv(env);
const companyRows = REAL.filter((r) => r.row).map((r) => ({ slug: slugify(r.company), ...r.row }));
const rowsDb = { schema: () => ({ from: () => { const q = { select: () => q, or: () => q, order: () => q, range: async (a, z) => ({ data: companyRows.slice(a, z + 1), error: null }) }; return q; } }) };
const icons = createCompanyIcons({ db: rowsDb });
icons.start();
app.use("/api/company-icon", createIconRouter());
app.use("/api/jobs", createJobsRouter({ index, icons, db: live, enabled: () => true, optionalAuth, requireAuth, limits: HIGH }).router);
app.use("/api/cart", createCartRouter({ index, icons, db: live, env, requireAuth, requiresActivePlan: async () => ({ ok: true }), cloudflare: null, limits: HIGH }));
app.use("/api/market", createMarketRouter({ service: createMarketService({ db: memoryDb(marketFixtureTables()), sample: true }), env }));
app.use("/api/leads", createLeadsRouter({ service: createLeadsService({ db: live, env, icons }), auth: requireAuth, env }));
app.use("/api/onboarding", createOnboardingRouter({ db: live, env, authenticate: requireAuth, maybeAuth: optionalAuth, limiter: (_q, _s, n) => n() }));
// Payment and passwords: short answers in place of the services behind them.
let recent = false; // signed in again with the password
const credit = (paise) => { db.rows("aa_wallets")[0].balance_paise += paise; return { ok: true, credited_paise: paise, balance_paise: db.rows("aa_wallets")[0].balance_paise }; };
let order = 0;
app.post("/api/autoapply/wallet/topup", requireAuth, (req, res) => { order = Number(req.body.amount_paise); res.json({ key_id: "sample", order_id: "order_sample", amount: order, currency: "INR" }); });
app.post("/api/autoapply/wallet/topup/verify", requireAuth, (_q, res) => res.json(credit(order)));
app.post("/api/payments/coupon", requireAuth, (req, res, next) => (req.body.code === "SAMPLE100" ? res.json(credit(10000)) : next()));
app.post("/api/autoapply/accounts/reveal", requireAuth, (_q, res) => (recent ? res.json({ password: "sample-Password-1" }) : res.status(401).json({ error: { code: "reauth_required", message: "Confirm it's you: sign in again to reveal saved passwords." } })));
app.use("/api/titles", (_q, _s, next) => { for (const s of db.rows("aa_index_searches")) if (s.status === "queued") Object.assign(s, { status: "done", by_title: Object.fromEntries(s.titles.map((t, i) => [t, Math.max(3, 46 - i * 4)])), total: s.titles.length * 19 }); next(); });
app.use("/api/titles", createTitlesRouter({ db: live, env, authenticate: requireAuth, limiters: { make: (_q, _s, n) => n(), search: (_q, _s, n) => n(), poll: (_q, _s, n) => n(), start: (_q, _s, n) => n() }, build: sampleTitles, requiresActivePlan: async () => ({ ok: true }), getUserPlan: async () => "pro" }));
app.use("/api/autoapply", createAutoApplyRouter({ db: live, mailDb: live, env, authenticate: requireAuth, requiresActivePlan: async () => ({ ok: true }), getUserPlan: async () => "pro", getUserCountry: async () => "IN" }));

// short samples for the rest
const plans = () => {
  const end = ago(-18); const cur = state.money;
  const sub = (plan, period, more) => ({ plan, status: "active", recurring: true, can_cancel: true, billing_period: period, current_period_end: end, cancel_at_period_end: false, price: { amount: cur === "USD" ? priceUsdCents(plan, period) : priceInrPaise(plan, period), currency: cur, period }, ...more });
  return { pro: sub("pro", "monthly"), max: sub("max", "monthly"), yearly: sub("pro", "yearly"), late: sub("pro", "monthly", { status: "past_due", grace_until: ago(-2) }), stopped: { ...sub("pro", "monthly"), plan: "free", paid_plan: "pro", status: "halted" },
    ending: sub("pro", "monthly", { cancel_at_period_end: true, can_cancel: false }), term: sub("max", "monthly", { recurring: false, can_cancel: false, price: null }) }[state.plan] || null;
};
app.get("/api/entitlements/me", requireAuth, (_q, res) => { const s = plans(); res.json({ plan: s?.plan || "free", limits: null, usage: {}, currency: state.money, currency_known: true, subscription: s }); });
app.get("/api/geo", (_q, res) => res.json({ country: state.money === "USD" ? "US" : "IN", currency: state.money }));
app.post("/api/profile/detect-country", (_q, res) => res.json({ country: "IN" }));
app.post("/api/events", (_q, res) => res.sendStatus(204));
app.get("/api/subscriptions/status", (_q, res) => res.json({ configured: state.selling === "1", subscription: plans() }));
// a pretend checkout: the page's own code runs, the Razorpay window itself is replaced in the browser test
app.post("/api/subscriptions/create", requireAuth, (req, res) => (state.selling === "1" ? res.json({ keyId: "sample", subscription_id: `sample_${req.body.plan}` }) : res.status(503).json({ error: "subscriptions_unconfigured" })));
app.post("/api/subscriptions/verify", requireAuth, (_q, res) => { state.plan = "pro"; res.json({ ok: true, plan: "pro", status: "active" }); });
app.post("/api/subscriptions/cancel", requireAuth, (_q, res) => { state.plan = state.plan === "stopped" ? "free" : "ending"; res.json({ ok: true }); });
app.post("/api/subscriptions/change", requireAuth, (_q, res) => res.status(409).json({ error: "failed", message: "Could not switch plans right now." }));
app.post("/api/payments/coupon", requireAuth, (req, res) => (req.body.code === "WELCOME" ? res.json({ plan: "pro", current_period_end: ago(-30), credited_paise: 30000 }) : res.status(400).json({ error: "invalid", message: "This code is not valid." })));
app.get("/api/blog", (_q, res) => res.json({ posts: state.posts === "0" ? [] : POSTS.map(({ content: _c, ...p }) => p) }));
app.get("/api/blog/:slug", (req, res) => { const post = POSTS.find((p) => p.slug === req.params.slug); return post ? res.json({ post }) : res.status(404).json({ error: "not_found" }); });
app.use("/api", (_q, res) => res.status(404).json({ error: "not_found", message: "Not in the sample server (scripts/newui/dev.mjs)." }));

// sign-in and the tables the browser reads itself
const session = () => ({ access_token: "e30.e30.sample", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "sample", user: USER });
app.post("/supa/auth/v1/token", (req, res) => { if (req.query.grant_type === "password") recent = true; res.json(session()); });
app.post("/supa/auth/v1/signup", (_q, res) => res.json(session()));
app.post("/supa/auth/v1/logout", (_q, res) => res.sendStatus(204));
app.get("/supa/auth/v1/user", (_q, res) => res.json(USER));
app.get("/supa/rest/v1/:table", (req, res) => { const rows = req.params.table === "profiles" ? [PROFILE] : []; /vnd\.pgrst\.object/.test(req.headers.accept || "") ? (rows[0] ? res.json(rows[0]) : res.status(406).json({ code: "PGRST116", message: "0 rows" })) : res.json(rows); });
app.all("/supa/rest/v1/:table", (req, res) => { if (req.params.table === "profiles" && req.body) Object.assign(PROFILE, req.body); res.status(201).json([]); });
app.use("/supa", (_q, res) => res.json({}));

app.use((err, _req, res, _next) => { console.error("[sample api]", err); res.status(500).json({ error: "failed" }); });
app.listen(API, "127.0.0.1", () => console.log(`sample API on http://localhost:${API}`));
await index.start();
const cacheDir = path.join(ROOT, "node_modules", `.vite-newui-${PORT}`);
// Bundling the packages takes 1.5 GB that Vite never gives back, so it is done first in a process that ends. Nothing to do when the cache is good.
spawnSync(process.execPath, ["--input-type=module", "-e", 'import { optimizeDeps, resolveConfig } from "vite"; const [root, cacheDir] = process.argv.slice(1); await optimizeDeps(await resolveConfig({ root, cacheDir, logLevel: "error" }, "serve")); process.exit(0);', ROOT, cacheDir], { cwd: ROOT, stdio: "inherit" });
const vite = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, host: "localhost", fs: { allow: [path.resolve(ROOT, ".."), realpathSync(path.join(ROOT, "node_modules"))] }, // node_modules may be a link (git worktrees)
   watch: { ignored: ["**/test/**", "**/lib/**", "**/routes/**", "**/scripts/**", "**/dist*/**"].map((p) => path.posix.join(ROOT.replaceAll("\\", "/"), p.slice(3))) } }, cacheDir });
await vite.listen();
console.log(`site on http://localhost:${PORT}`);
// It stops itself when it gets big, and when nobody used it for two hours.
setInterval(() => {
  const mb = Math.round(process.memoryUsage().rss / 1048576);
  const why = mb > 1200 ? `it uses ${mb} MB` : Date.now() - used > 2 * 3600_000 ? "nobody used it for two hours" : "";
  if (why) { console.log(`sample site stopped: ${why}. Start it again with npm run dev:newui.`); process.exit(0); }
}, 20_000).unref();
