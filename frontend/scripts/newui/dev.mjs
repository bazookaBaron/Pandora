/**
 * The redesign on this machine with sample data only: no keys, no real database, nothing leaves the computer.
 *
 *   npm run dev:newui                     site on http://localhost:5199, its API on 5200
 *   npm run dev:newui -- --port 5299      another pair of ports
 *
 * Real routers (jobs, cart, market, contacts, Auto Apply) over made-up rows in memory. Catalogues of practice questions are short samples.
 * Sign in with any e-mail and password (it is not checked), or use shot.py --in.
 * States for screenshots, kept until changed: /api/__dev?cart_ready=0 (Auto Apply not ready), ?balance=0, ?consent=0, ?cart=0 and ?leads=0 and
 * ?market=0 and ?jobs=0 (switched off), ?slow=1500 (ms), ?fail=jobs|cart|market|leads (500), ?reset=1.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer } from "vite";
import { REQUIRED_QUESTIONS } from "../../lib/autoapply/profileGate.js";
import { createFakeDb } from "../../test/fixtures/fakeSupabase.mjs";
import { manyJobs, writeJobsFile } from "../../test/fixtures/jobsFile.mjs";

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
  NODE_ENV: "development", PORT: String(API), JOBS_SEARCH_ENABLED: "1", JOBS_SEARCH_FILE: FILE, JOBS_SEARCH_DIR: path.join(DIR, "live"), APPLY_CART_ENABLED: "1", AUTOAPPLY_ENABLED: "1",
  MARKET_ENABLED: "1", LEADS_ENABLED: "1", VITE_NEW_UI: process.env.VITE_NEW_UI ?? "1", VITE_AUTOAPPLY: "1", VITE_MARKET: "1", VITE_SUPABASE_URL: `http://localhost:${API}/supa`, VITE_SUPABASE_PUBLISHABLE_KEY: "sample", SUPABASE_URL: `http://localhost:${API}/supa`, SUPABASE_SERVICE_ROLE_KEY: "sample",
});
const pad = (n) => String(n).padStart(2, "0");
const d = new Date();
if (!existsSync(FILE)) {
  const jobs = manyJobs(6000, { end: Math.floor(d / 1000) });
  writeJobsFile(FILE, jobs, { version: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}Z` });
}

// after the environment is set
const { jobsIndexFromEnv } = await import("../../lib/jobsIndex.js");
const { createJobsRouter } = await import("../../routes/jobs.js");
const { createCartRouter } = await import("../../routes/cart.js");
const { createMarketRouter } = await import("../../routes/market.js");
const { createMarketService } = await import("../../lib/market.js");
const { marketFixtureTables, memoryDb } = await import("../../lib/marketFixtures.js");
const { createLeadsRouter } = await import("../../routes/leads.js");
const { FIELDS, createLeadsService } = await import("../../lib/leads.js");
const { createAutoApplyRouter } = await import("../../routes/autoapply.js");

const ME = "11111111-1111-4111-8111-111111111111";
const USER = { id: ME, aud: "authenticated", role: "authenticated", email: "asha@example.test", app_metadata: {}, user_metadata: { full_name: "Asha Example" }, created_at: "2026-01-05T10:00:00Z" };
const PROFILE = { id: ME, email: USER.email, full_name: "Asha Example", position: "Business Analyst", company: "Northfield Foods", years_of_experience: 4, country: "IN", avatar_url: null, receive_referral_notifications: true };
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

const start = () => ({ cart_ready: "1", balance: "150000", consent: "1", cart: "1", leads: "1", market: "1", jobs: "1", slow: "0", fail: "" });
let state = start();
let db;
function fill() {
  db = createFakeDb({
    aa_profiles: [{ user_id: ME, consent_at: state.consent === "1" ? ago(20) : null, onboarding_done: true, resume_path: "sample.pdf", apply_alias: "asha.e@mail.example.test", prefs: { apply_country: "IN" }, profile: { name: "Asha Example", phone: "+91 98765 43210", location: "Pune", education: [{ school: "Sample University" }] } }],
    aa_answers: Object.keys(REQUIRED_QUESTIONS).map((question_key) => ({ user_id: ME, question_key, answer: question_key === "facts.currently_employed" ? "No" : "1" })),
    aa_wallets: [{ user_id: ME, balance_paise: Number(state.balance), held_paise: 0 }],
    aa_health: [{ component: "scheduler", status: "ok", last_seen: new Date(Date.now() + 3600_000).toISOString(), stats: { ...(state.cart_ready === "1" ? { cart_ready: 1 } : {}), interval_s: 300 } }],
  });
  db.rpc = async (name, a) => ({ data: RPC[name] ? RPC[name](a) : null, error: RPC[name] ? null : { code: "PGRST202", message: `no ${name}` } });
}

// contacts: made-up people
const CO = ["Northfield Foods", "Harbour Bank", "Pinecone Labs", "Alder Tools", "Meridian Infra", "Brightline", "Greenfield School", "Sahyadri Care", "Cedar Insurance", "Quantum Retail"];
const KIND = ["recruiter", "hr", "shared", "hr_head", "campus", "recruiter"];
const FIRST = ["Asha", "Daniel", "Priya", "Marta", "Rohan", "Elena", "Sam", "Nikhil", "Julia", "Omar"];
const ids = Object.keys(FIELDS);
const LEADS = Array.from({ length: 240 }, (_, i) => {
  const type = KIND[i % KIND.length]; const company = CO[(i * 7) % CO.length]; const slug = company.toLowerCase().replace(/ /g, "-");
  const country = ["IN", "US", "EU", "IN"][i % 4]; const name = type === "shared" ? null : `${FIRST[i % 10]} ${"RSKMTB"[i % 6]}.`;
  return {
    id: i + 1, type, shared: type === "shared", name, title: type === "shared" ? null : { recruiter: "Recruiter", hr: "HR Manager", hr_head: "Head of HR", campus: "Campus Hiring Lead" }[type], company: { slug, name: company, logo: null },
    fields: [ids[i % ids.length], ids[(i * 5 + 2) % ids.length]], country, country_basis: "contact", open_jobs: (i * 13) % 60, has_email: i % 9 !== 0, email_hint: i % 9 ? (type === "shared" ? `c•••••@${slug}.example` : `${FIRST[i % 10][0].toLowerCase()}•••@${slug}.example`) : null,
    has_linkedin: i % 3 === 0, source: "lca", seen_at: ago(i % 60).slice(0, 10), matched: null, revealed: i === 2,
    pay: i % 2 ? { field: ids[i % ids.length], country, currency: { IN: "INR", US: "USD", EU: "EUR" }[country], level: null, low: 1_200_000 / (country === "IN" ? 1 : 15), median: 1_800_000 / (country === "IN" ? 1 : 15), high: 2_600_000 / (country === "IN" ? 1 : 15), samples: 12 + i, source: "6figr", as_of: "2026-12-01" } : null,
  };
});
const shown = new Set([3]);
const leadRows = (a) => LEADS.filter((r) => (!a.p_families || a.p_families.some((f) => r.fields.includes(f))) && (!a.p_company || r.company.name.toLowerCase().includes(a.p_company.toLowerCase())) && (!a.p_country || r.country === a.p_country)
  && (!a.p_type || r.type === a.p_type) && (a.p_open === null || a.p_open === undefined || r.open_jobs > 0 === a.p_open) && (!a.p_role || (a.p_role_families || []).some((f) => r.fields.includes(f))));
const tally = (rows, of) => { const m = new Map(); for (const r of rows) for (const k of [of(r)].flat()) m.set(k, (m.get(k) || 0) + 1); return [...m].map(([k, n]) => ({ k, n })).sort((x, y) => y.n - x.n); };
const RPC = {
  lead_list: (a) => { const rows = leadRows(a); return { total: rows.length, rows: rows.slice(a.p_offset, a.p_offset + a.p_limit).map((r) => ({ ...r, revealed: shown.has(r.id) })) }; },
  lead_facets: (a) => { const rows = leadRows(a); return { total: rows.length, field: tally(rows, (r) => r.fields), type: tally(rows, (r) => r.type), country: tally(rows, (r) => r.country), open_jobs: rows.filter((r) => r.open_jobs).length, company: tally(rows, (r) => r.company.slug).map((x) => ({ ...x, name: LEADS.find((r) => r.company.slug === x.k).company.name })) }; },
  lead_reveals_today: () => shown.size,
  lead_reveal: ({ p_contact, p_limit }) => {
    const r = LEADS.find((x) => x.id === Number(p_contact));
    if (!r?.has_email) return { status: "not_found", used: shown.size };
    if (!shown.has(r.id) && shown.size >= p_limit) return { status: "limit", used: shown.size };
    shown.add(r.id);
    return { status: "ok", used: shown.size, contact: { id: r.id, name: r.name, title: r.title, email: `${r.shared ? "careers" : FIRST[(r.id - 1) % 10].toLowerCase()}@${r.company.slug}.example`, linkedin_url: null, source: "lca", source_url: null, seen_at: r.seen_at } };
  },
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
app.use((req, res, next) => { res.set({ "Access-Control-Allow-Origin": req.headers.origin || "*", "Access-Control-Allow-Headers": "*, authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer, accept-profile, content-profile", "Access-Control-Allow-Methods": "*" }); return req.method === "OPTIONS" ? res.sendStatus(204) : next(); });
app.use(express.json({ limit: "5mb" }));
app.get("/api/__dev", (req, res) => { if (req.query.reset) state = start(); Object.assign(state, req.query); if (req.query.reset || req.query.balance || req.query.cart_ready || req.query.consent) { const cart = db.tables.apply_cart; fill(); if (cart && !req.query.reset) db.tables.apply_cart = cart; } res.json(state); });
app.use("/api", (req, res, next) => {
  const part = req.path.split("/")[1];
  const go = () => (state[part] === "0" ? res.status(404).json({ error: { code: "not_enabled", message: "This is not available yet." } }) : state.fail === part ? res.status(500).json({ error: { code: "failed", message: "This did not load. Try again." } }) : next());
  return Number(state.slow) ? setTimeout(go, Number(state.slow)) : go();
});

const HIGH = { all: 1e6, search: 1e6, facets: 1e6, suggest: 1e6, job: 1e6, write: 1e6, read: 1e6, start: 1e6 };
const index = jobsIndexFromEnv(env);
app.use("/api/jobs", createJobsRouter({ index, db: live, enabled: () => true, optionalAuth, requireAuth, limits: HIGH }).router);
app.use("/api/cart", createCartRouter({ index, db: live, env, requireAuth, requiresActivePlan: async () => ({ ok: true }), cloudflare: null, limits: HIGH }));
app.use("/api/market", createMarketRouter({ service: createMarketService({ db: memoryDb(marketFixtureTables()), sample: true }), env }));
app.use("/api/leads", createLeadsRouter({ service: createLeadsService({ db: live, env }), auth: requireAuth, env }));
app.use("/api/autoapply", createAutoApplyRouter({ db: live, mailDb: createFakeDb(), env, authenticate: requireAuth, requiresActivePlan: async () => ({ ok: true }), getUserPlan: async () => "pro", getUserCountry: async () => "IN" }));

// short samples for the rest
const list = (items, more = {}) => ({ items, total: items.length, locked: 0, lockedCount: 0, limit: null, page: 1, pageSize: 50, pageCount: 1, filteredCount: items.length, ...more });
const DSA = ["Two Sum|EASY|Array,Hash Table", "Valid Parentheses|EASY|Stack", "Merge Intervals|MEDIUM|Array,Sorting", "LRU Cache|MEDIUM|Design,Linked List", "Number of Islands|MEDIUM|Graph,BFS", "Word Ladder|HARD|Graph,BFS", "Trapping Rain Water|HARD|Two Pointers", "Course Schedule|MEDIUM|Graph"].map((x, i) => { const [title, difficulty, topics] = x.split("|"); return { id: i + 1, title, difficulty, topics: topics.split(","), company: ["Amazon", "Google", "Microsoft"].slice(i % 3), companies: ["Amazon", "Google", "Microsoft"].slice(i % 3), link: `https://leetcode.com/problems/${title.toLowerCase().replace(/ /g, "-")}/` }; });
const LLD = ["Parking Lot", "Elevator System", "Splitwise", "Rate Limiter", "Chess Game"].map((title, i) => ({ id: i + 1, title, slug: title.toLowerCase().replace(/ /g, "-"), description: `Design a ${title.toLowerCase()}.`, difficulty: ["EASY", "MEDIUM", "HARD"][i % 3], companies: ["Amazon", "Uber"], company: ["Amazon", "Uber"], created_at: ago(i) }));
const HLD = ["URL Shortener", "News Feed", "Ride Sharing", "Chat App", "Video Streaming"].map((title, i) => ({ id: i + 1, title, question: title, slug: String(i + 1), description: `Design a ${title.toLowerCase()} for 10 million users.`, difficulty: ["EASY", "MEDIUM", "HARD"][i % 3], companies: ["Google", "Meta"], locked: false }));
app.get("/api/catalog/dsa", (req, res) => { const q = String(req.query.search || "").toLowerCase(); res.json(list(DSA.filter((x) => x.title.toLowerCase().includes(q)), { companyLock: false })); });
app.get("/api/catalog/lld", (_q, res) => res.json(list(LLD)));
app.get("/api/catalog/lld/:slug", (q, res) => { const item = LLD.find((x) => x.slug === q.params.slug); item ? res.json({ item }) : res.status(404).json({ error: "not_found" }); });
app.get("/api/catalog/hld", (_q, res) => res.json(list(HLD, { access: "full" })));
app.get("/api/catalog/hld/:id", (q, res) => { const item = HLD.find((x) => String(x.id) === q.params.id); item ? res.json({ item }) : res.status(404).json({ error: "not_found" }); });
app.get("/api/catalog/companies", (_q, res) => res.json({ companies: ["Amazon", "Google", "Microsoft"] }));
app.get("/api/catalog/interview", (_q, res) => res.json({ questions: [], categories: [] }));
app.get("/api/entitlements/me", requireAuth, (_q, res) => res.json({ plan: "free", limits: null, usage: {}, currency: "INR", currency_known: true, subscription: null }));
app.get("/api/onboarding", (_q, res) => res.json({ enabled: false }));
app.get("/api/geo", (_q, res) => res.json({ country: "IN" }));
app.post("/api/profile/detect-country", (_q, res) => res.json({ country: "IN" }));
app.post("/api/events", (_q, res) => res.sendStatus(204));
app.get("/api/referrals/mine", (_q, res) => res.json({ requests: [] }));
app.get("/api/referrals/open", (_q, res) => res.json({ requests: [] }));
app.get("/api/subscriptions/status", (_q, res) => res.json({ subscription: null }));
app.get("/api/stats/overview", requireAuth, (_q, res) => res.json({}));
app.get("/api/blog", (_q, res) => res.json({ posts: [] }));
app.use("/api", (_q, res) => res.status(404).json({ error: "not_found", message: "Not in the sample server (scripts/newui/dev.mjs)." }));

// sign-in and the tables the browser reads itself
const session = () => ({ access_token: "e30.e30.sample", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "sample", user: USER });
app.post("/supa/auth/v1/token", (_q, res) => res.json(session()));
app.post("/supa/auth/v1/signup", (_q, res) => res.json(session()));
app.post("/supa/auth/v1/logout", (_q, res) => res.sendStatus(204));
app.get("/supa/auth/v1/user", (_q, res) => res.json(USER));
app.get("/supa/rest/v1/:table", (req, res) => { const rows = req.params.table === "profiles" ? [PROFILE] : []; /vnd\.pgrst\.object/.test(req.headers.accept || "") ? (rows[0] ? res.json(rows[0]) : res.status(406).json({ code: "PGRST116", message: "0 rows" })) : res.json(rows); });
app.all("/supa/rest/v1/:table", (req, res) => { if (req.params.table === "profiles" && req.body) Object.assign(PROFILE, req.body); res.status(201).json([]); });
app.use("/supa", (_q, res) => res.json({}));

app.use((err, _req, res, _next) => { console.error("[sample api]", err); res.status(500).json({ error: "failed" }); });
app.listen(API, "127.0.0.1", () => console.log(`sample API on http://localhost:${API}`));
await index.start();
const vite = await createServer({ root: ROOT, server: { port: PORT, strictPort: true, host: "localhost" }, cacheDir: path.join(ROOT, "node_modules", `.vite-newui-${PORT}`) });
await vite.listen();
console.log(`site on http://localhost:${PORT}`);
