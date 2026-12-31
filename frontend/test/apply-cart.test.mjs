// The Auto Apply cart: eligibility, list, quote, start (double click, balance, changed cart), other users, switches. In memory; the SQL
// function is imitated here by hand; apply-cart.pg.mjs runs the real one.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";
import express from "express";
import { CART_MAX, MANUAL_SOURCES, taskReason } from "../lib/applyCart.js";
import { batchState, canRestart, restartBatch } from "../lib/autoapply/batchStates.js";
import { REQUIRED_QUESTIONS } from "../lib/autoapply/profileGate.js";
import { retriggerFor, startBatch } from "../lib/autoapply/wallet.js";
import { MANIFEST, createJobsIndex, jobsIndexFromEnv } from "../lib/jobsIndex.js";
import { createCartRouter } from "../routes/cart.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";
import { keyOf, writeJobsFile } from "./fixtures/jobsFile.mjs";

const NOW = new Date("2026-12-31T10:00:00Z");
const ANN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const closers = [];
after(async () => { for (const c of closers) await c(); });
const HIGH = { all: 1e6, read: 1e6, write: 1e6, start: 1e6 };

const job = (n, over = {}) => {
  const url = over.url || `https://boards.greenhouse.io/acme${n}/jobs/${n}`;
  return { key: keyOf(url), url, title: `Engineer ${n}`, company: `Acme ${n}`, company_slug: `acme-${n}`, location: "Pune, India", country: "IN", source: "greenhouse", auto_apply: true, posted_at: "2026-12-20T00:00:00.000Z", date_is_exact: true, ...over };
};
const answers = Object.keys(REQUIRED_QUESTIONS).map((question_key) => ({ question_key, answer: question_key === "facts.currently_employed" ? "No" : "1" }));
const ready = (user_id) => ({
  user_id, consent_at: NOW.toISOString(), onboarding_done: true, resume_path: "r.pdf", apply_alias: `${user_id.slice(0, 4)}@mail.test`,
  prefs: { apply_country: "IN" }, profile: { name: "Ann Example", phone: "+911", location: "Pune", education: [{ school: "S" }] },
});

const scheduler = (over = {}) => ({ component: "scheduler", status: "ok", last_seen: NOW.toISOString(), stats: { cart_ready: 1, interval_s: 300 }, ...over });

/** The same steps as aa_wallet_start_batch_cart; no await inside, like the wallet row lock. */
function startCartRpc(db, a) {
  const wallet = db.rows("aa_wallets").find((w) => w.user_id === a.p_user) || { balance_paise: 0 };
  const same = db.rows("aa_batches").find((b) => b.user_id === a.p_user && b.cart_request === a.p_request);
  if (same) return { ok: true, already: true, batch_id: same.id, balance_paise: wallet.balance_paise };
  const rows = db.rows("apply_cart").filter((r) => r.user_id === a.p_user && a.p_keys.includes(r.key));
  if (!rows.length) return { ok: false, reason: "cart_empty" };
  if (rows.length !== new Set(a.p_keys).size) return { ok: false, reason: "cart_changed" };
  const need = rows.length * a.p_rate_product;
  if (wallet.balance_paise < need) return { ok: false, reason: "insufficient_balance", balance_paise: wallet.balance_paise, needed_paise: need, shortfall_paise: need - wallet.balance_paise };
  const id = `aaaaaaaa-0000-4000-8000-${String(db.rows("aa_batches").length + 1).padStart(12, "0")}`;
  db.rows("aa_batches").push({ id, user_id: a.p_user, status: "shortlisting", credits_total: rows.length, credits_used: 0, rate_paise: a.p_rate_product, rate_service_paise: a.p_rate_service, cart_request: a.p_request, purchased_at: NOW.toISOString() });
  for (const { added_at: _t, ...r } of rows) db.rows("aa_batch_jobs").push({ ...r, batch_id: id, state: "new", reason: null, job_key: null });
  db.tables.apply_cart = db.rows("apply_cart").filter((r) => !rows.includes(r));
  return { ok: true, batch_id: id, balance_paise: wallet.balance_paise, jobs: rows.length };
}

async function site({ jobs = [], env = {}, balance = 100_000, plan = true, index, seed = {} } = {}) {
  const file = new Map(jobs.map((j) => [j.key, j]));
  const db = createFakeDb({
    aa_profiles: [ready(ANN), ready(BOB)], aa_answers: [ANN, BOB].flatMap((user_id) => answers.map((a) => ({ user_id, ...a }))),
    aa_wallets: [{ user_id: ANN, balance_paise: balance, held_paise: 0 }, { user_id: BOB, balance_paise: balance, held_paise: 0 }], aa_health: [scheduler()], ...seed,
  });
  db.starts = 0;
  db.rpc = async (name, a) => { assert.equal(name, "aa_wallet_start_batch_cart"); db.starts++; return { data: startCartRpc(db, a), error: null }; };
  const live = index || { current: () => ({ reader: { call: async (op, { keys }) => { assert.equal(op, "jobs"); return keys.map((k) => file.get(k) || null); } } }) };
  const app = express();
  app.use(express.json());
  app.use("/api/cart", createCartRouter({
    index: live, db, limits: HIGH, cloudflare: null, now: () => NOW, env: { APPLY_CART_ENABLED: "1", AUTOAPPLY_ENABLED: "1", ...env },
    requiresActivePlan: async () => ({ ok: plan }),
    requireAuth: (req, res, next) => { const id = req.headers.authorization; if (!id) return res.status(401).json({ error: "auth required" }); req.user = { id, email: "a@mail.test" }; next(); },
  }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  closers.unshift(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  const call = async (method, p, { user = ANN, body } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/cart${p}`, { method, headers: { ...(user ? { authorization: user } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const start = async (user = ANN) => { const q = (await call("GET", "/quote", { user })).body; return { request_id: q.request_id, jobs: q.jobs.ready || undefined }; };
  return { db, file, call, start };
}

test("add, list, remove, clear: the snapshot comes from the live file, not from the browser", async () => {
  const [a, b, c] = [job(1), job(2), job(3)];
  const s = await site({ jobs: [a, b, c] });
  const add = await s.call("POST", `/items/${a.key}`, { body: { title: "Forged", source: "greenhouse", url: "https://evil.example" } });
  assert.equal(add.status, 200);
  assert.deepEqual([add.body.item.title, add.body.item.url, add.body.count, add.body.max], ["Engineer 1", a.url, 1, 100]);
  assert.equal((await s.call("POST", `/items/${a.key}`)).body.count, 1, "adding twice keeps one");
  const many = await s.call("POST", "/items", { body: { keys: [b.key, c.key, "0000000000000000"] } });
  assert.deepEqual([many.body.added.length, many.body.count, many.body.skipped.map((x) => x.code)], [2, 3, ["closed"]]);
  const list = (await s.call("GET", "")).body;
  assert.deepEqual([list.count, list.ready, list.items.every((i) => i.ready && !i.reason)], [3, 3, true]);
  assert.equal((await s.call("DELETE", `/items/${b.key}`)).status, 200);
  assert.equal((await s.call("GET", "")).body.count, 2);
  assert.deepEqual((await s.call("DELETE", "/")).body.items, []);
  assert.equal(s.db.rows("apply_cart").length, 0);
  assert.equal((await s.call("POST", "/items", { body: { keys: ["x"] } })).status, 400);
  assert.equal((await s.call("GET", "", { user: null })).status, 401);
});

test("jobs that can not be added get a plain reason", async () => {
  const linkedin = job(1, { source: "linkedin", auto_apply: false });
  const icims = job(2, { source: "icims", auto_apply: false });
  const tcs = job(3, { source: "tcs" });
  const abroad = job(4, { country: "US" });
  const s = await site({ jobs: [linkedin, icims, tcs, abroad, job(5)] });
  const code = async (key) => { const r = await s.call("POST", `/items/${key}`); assert.equal(r.status, 409); assert.ok(r.body.error.message); return r.body.error.code; };
  assert.equal(await code(linkedin.key), "unsupported_board");
  assert.equal(await code(icims.key), "unsupported_board");
  assert.equal(await code(tcs.key), "unsupported_board", "on the applier's list, but it only hands the job back");
  assert.equal(await code(abroad.key), "country_not_allowed");
  assert.equal(await code("0123456789abcdef"), "closed");
  assert.equal(s.db.rows("apply_cart").length, 0);
  assert.deepEqual([...MANUAL_SOURCES], ["tcs", "infosys", "cognizant"]);
});

test("applied, queued or waiting jobs are refused, also when the applier stored the advert under another key", async () => {
  const jobs = [1, 2, 3, 4, 5].map((n) => job(n));
  const full = (j) => `greenhouse:x:${createHash("sha256").update(j.url).digest("hex")}`;
  const t = (j, over) => ({ user_id: ANN, job_key: full(j), status: "queued", reason_code: null, evidence: {}, updated_at: NOW.toISOString(), ...over });
  const s = await site({ jobs, seed: {
    aa_tasks: [t(jobs[0], { status: "applied" }), t(jobs[1]), t(jobs[2], { job_key: "greenhouse:acme3:3", status: "needs_you" }), t(jobs[3], { status: "cancelled", reason_code: "batch_closed" }), t(jobs[4], { user_id: BOB })],
    aa_jobs: [{ job_key: "greenhouse:acme3:3", url: jobs[2].url }],
  } });
  const { body } = await s.call("POST", "/items", { body: { keys: jobs.map((j) => j.key) } });
  assert.deepEqual(body.skipped.map((x) => x.code), ["already_applied", "in_batch", "in_batch"]);
  assert.equal(body.added.length, 2, "a cancelled task and another user's task do not matter");
});

test("rules for earlier tries", () => {
  const now = NOW.getTime();
  const old = new Date(now - 48 * 3600_000).toISOString();
  const r = (o) => taskReason({ status: "skipped", updated_at: old, evidence: {}, ...o }, now);
  assert.equal(r({ reason_code: "job_closed" }), null);
  assert.equal(r({ reason_code: "job_closed", updated_at: NOW.toISOString() }), "tried_before");
  assert.equal(r({ reason_code: "job_closed", evidence: { repicks: 2 } }), "tried_before");
  assert.equal(r({ reason_code: "experience_mismatch" }), "tried_before");
  assert.equal(r({ reason_code: "unverified_submission" }), "already_applied");
  assert.equal(r({ status: "cancelled", reason_code: "verify_submission" }), "already_applied");
  assert.equal(r({ status: "cancelled", evidence: { submit_pressed: true } }), "already_applied");
});

test("the cart holds one batch", async () => {
  const jobs = Array.from({ length: CART_MAX + 1 }, (_, i) => job(i + 1));
  const s = await site({ jobs, balance: 10_000_000 });
  assert.equal((await s.call("POST", "/items", { body: { keys: jobs.slice(0, 100).map((j) => j.key) } })).body.count, 100);
  const r = await s.call("POST", `/items/${jobs[100].key}`);
  assert.deepEqual([r.status, r.body.error.code], [409, "cart_full"]);
});

test("quote: price, wallet, limits, slower companies and what is missing", async () => {
  const jobs = [1, 2, 3, 4].map((n) => job(n, { company: "Acme" }));
  const s = await site({ jobs, balance: 7000 });
  await s.call("POST", "/items", { body: { keys: jobs.map((j) => j.key) } });
  const q = (await s.call("GET", "/quote")).body;
  assert.deepEqual(q.jobs, { in_cart: 4, ready: 4, not_ready: 0 });
  assert.deepEqual(q.price, { each_paise: 3000, total_paise: 12000 });
  assert.deepEqual([q.wallet.balance_paise, q.wallet.shortfall_paise], [7000, 5000]);
  assert.deepEqual(q.limits.slower, [{ company: "Acme", jobs: 4 }]);
  assert.deepEqual([q.blockers, q.can_start, q.missing], [["insufficient_balance"], false, []]);
  Object.assign(s.db.rows("aa_profiles")[0], { resume_path: null });
  const q2 = (await s.call("GET", "/quote")).body;
  assert.deepEqual(q2.missing.map((m) => [m.key, m.required]), [["resume", true]]);
  assert.ok(q2.blockers.includes("setup"));
  const r = await s.call("POST", "/start", { body: await s.start() });
  assert.deepEqual([r.status, r.body.error.code, r.body.missing[0].key], [409, "profile_incomplete", "resume"]);
});

test("a double click starts one batch, at the same moment and later", async () => {
  const jobs = [job(1), job(2)];
  const s = await site({ jobs });
  await s.call("POST", "/items", { body: { keys: jobs.map((j) => j.key) } });
  const body = await s.start();
  const two = await Promise.all([s.call("POST", "/start", { body }), s.call("POST", "/start", { body })]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 201]);
  assert.equal(two[0].body.batch.id, two[1].body.batch.id);
  const third = await s.call("POST", "/start", { body });
  assert.deepEqual([third.status, third.body.already, third.body.batch.id], [200, true, two[0].body.batch.id]);
  assert.equal(s.db.rows("aa_batches").length, 1);
  assert.equal(s.db.rows("aa_batch_jobs").length, 2);
  assert.equal(s.db.rows("apply_cart").length, 0);
  assert.equal((await s.call("POST", `/items/${jobs[0].key}`)).body.error.code, "in_batch", "before the scheduler made its task");
});

test("a click whose twin finishes while it is still reading gets the twin's batch, not an error", async () => {
  const j = job(1);
  const s = await site({ jobs: [j] });
  await s.call("POST", `/items/${j.key}`);
  const body = await s.start();
  const get = s.file.get.bind(s.file);
  s.file.get = (k) => {                                                     // the cart is read, its jobs are being looked up
    s.file.get = get;
    startCartRpc(s.db, { p_user: ANN, p_request: body.request_id, p_keys: [j.key], p_rate_product: 3000, p_rate_service: 3000 });
    return get(k);
  };
  const r = await s.call("POST", "/start", { body });
  assert.deepEqual([r.status, r.body.already, r.body.batch.id, s.db.rows("aa_batches").length], [200, true, s.db.rows("aa_batches")[0].id, 1]);
});

test("too little money: nothing starts and the cart stays", async () => {
  const jobs = [job(1), job(2)];
  const s = await site({ jobs, balance: 5999 });
  await s.call("POST", "/items", { body: { keys: jobs.map((j) => j.key) } });
  const r = await s.call("POST", "/start", { body: await s.start() });
  assert.deepEqual([r.status, r.body.error.code, r.body.shortfall_paise], [402, "insufficient_balance", 1]);
  assert.deepEqual([s.db.rows("aa_batches").length, s.db.rows("apply_cart").length], [0, 2]);
});

test("a job that closes between the quote and the start stays in the cart and is not part of the batch", async () => {
  const jobs = [job(1), job(2), job(3)];
  const s = await site({ jobs });
  await s.call("POST", "/items", { body: { keys: jobs.map((j) => j.key) } });
  const body = await s.start();
  s.file.delete(jobs[1].key);
  const r = await s.call("POST", "/start", { body });
  assert.deepEqual([r.status, r.body.started, r.body.left.map((i) => i.reason)], [201, 2, ["closed"]]);
  assert.deepEqual(s.db.rows("aa_batch_jobs").map((x) => x.key).sort(), [jobs[0].key, jobs[2].key].sort());
  assert.deepEqual([(await s.call("GET", "")).body.items[0].reason, s.db.rows("aa_batches")[0].credits_total], ["closed", 2]);
});

test("no start until the scheduler says it knows carts; a run that already started is still returned", async () => {
  const jobs = [job(1)];
  const s = await site({ jobs });
  await s.call("POST", `/items/${jobs[0].key}`);
  const body = await s.start();
  const ago = (min) => new Date(NOW.getTime() - min * 60_000).toISOString();
  const old = [null, scheduler({ stats: { interval_s: 300, queued: 4 } }), scheduler({ status: "error", stats: { reason: "pass_failed", interval_s: 300 } }), scheduler({ last_seen: ago(11) })];
  for (const row of old) {
    s.db.tables.aa_health = row ? [row] : [];
    const q = (await s.call("GET", "/quote")).body;
    assert.deepEqual([q.blockers, q.can_start], [["applier_not_ready"], false]);
    const r = await s.call("POST", "/start", { body });
    assert.deepEqual([r.status, r.body.error.code], [503, "applier_not_ready"]);
  }
  assert.deepEqual([s.db.starts, s.db.rows("apply_cart").length], [0, 1]);
  s.db.tables.aa_health = [scheduler({ status: "warn", last_seen: ago(9) })];
  assert.equal((await s.call("POST", "/start", { body })).status, 201);
  s.db.tables.aa_health = [];
  assert.deepEqual((({ status, body: b }) => [status, b.already])(await s.call("POST", "/start", { body })), [200, true]);
});

test("a cart that changed since the quote is not started", async () => {
  const jobs = [job(1), job(2)];
  const s = await site({ jobs });
  await s.call("POST", `/items/${jobs[0].key}`);
  const body = await s.start();
  await s.call("POST", `/items/${jobs[1].key}`);
  assert.equal((await s.call("POST", "/start", { body })).body.error.code, "cart_changed");
  const now = await s.start();
  assert.equal((await s.call("POST", "/start", { body: { ...now, jobs: 1 } })).body.error.code, "cart_changed", "never more jobs than the user saw");
  assert.equal(s.db.starts, 0);
  assert.equal((await s.call("POST", "/start", { body: {} })).status, 400);
});

test("someone else's cart, request and batch are out of reach", async () => {
  const [a, b] = [job(1), job(2)];
  const s = await site({ jobs: [a, b] });
  await s.call("POST", `/items/${a.key}`);
  await s.call("POST", `/items/${b.key}`, { user: BOB });
  await s.call("DELETE", `/items/${a.key}`, { user: BOB });
  assert.deepEqual((await s.call("GET", "", { user: BOB })).body.items.map((i) => i.key), [b.key]);
  const body = await s.start(ANN);
  assert.equal((await s.call("POST", "/start", { user: BOB, body })).body.error.code, "cart_changed");
  const { batch } = (await s.call("POST", "/start", { body })).body;
  assert.equal(batch.user_id, ANN);
  assert.equal((await s.call("GET", `/batches/${batch.id}`, { user: BOB })).status, 404);
  await s.call("DELETE", "/", { user: ANN });
  assert.equal((await s.call("GET", "", { user: BOB })).body.count, 1);
});

test("no plan, no terms: 403; the monthly limit: 409", async () => {
  const j = job(1);
  const noPlan = await site({ jobs: [j], plan: false });
  await noPlan.call("POST", `/items/${j.key}`);
  assert.equal((await noPlan.call("GET", "/quote")).body.missing[0].key, "plan");
  assert.deepEqual((await noPlan.call("POST", "/start", { body: await noPlan.start() })).body.error.code, "not_eligible");
  const s = await site({ jobs: [j], seed: { aa_batches: [{ user_id: ANN, status: "running", credits_total: 1000, purchased_at: NOW.toISOString() }] } });
  await s.call("POST", `/items/${j.key}`);
  assert.deepEqual((await s.call("GET", "/quote")).body.blockers, ["monthly_cap"]);
  assert.equal((await s.call("POST", "/start", { body: await s.start() })).body.error.code, "monthly_cap");
  s.db.rows("aa_profiles")[0].consent_at = null;
  const r = await s.call("POST", "/start", { body: await s.start() });
  assert.deepEqual([r.status, r.body.error.code], [403, "consent_required"]);
});

test("what became of each chosen job", async () => {
  const jobs = [job(1), job(2), job(3)];
  const s = await site({ jobs });
  await s.call("POST", "/items", { body: { keys: jobs.map((j) => j.key) } });
  const { batch } = (await s.call("POST", "/start", { body: await s.start() })).body;
  const rows = s.db.rows("aa_batch_jobs");
  Object.assign(rows.find((r) => r.key === jobs[0].key), { state: "queued", job_key: "k1" });
  Object.assign(rows.find((r) => r.key === jobs[1].key), { state: "dropped", reason: "closed" });
  s.db.rows("aa_tasks").push({ id: "t1", user_id: ANN, batch_id: batch.id, job_key: "k1", status: "applied", reason_code: null, submitted_at: NOW.toISOString() });
  const { body } = await s.call("GET", `/batches/${batch.id}`);
  assert.deepEqual(body.jobs.map((j) => [j.state, j.reason]), [["applied", null], ["not_sent", "closed"], ["waiting", null]]);
});

test("off by default; 503 while the file loads or sql/84 is missing", async () => {
  const j = job(1);
  for (const env of [{ APPLY_CART_ENABLED: undefined }, { APPLY_CART_ENABLED: "0" }, { AUTOAPPLY_ENABLED: undefined }]) {
    const s = await site({ jobs: [j], env });
    const r = await s.call("GET", "");
    assert.deepEqual([r.status, r.body.error.code], [404, "not_enabled"]);
  }
  const loading = await site({ index: { current: () => null } });
  assert.deepEqual((await loading.call("POST", `/items/${j.key}`)).body.error.code, "loading");
  const s = await site({ jobs: [j] });
  const from = s.db.from;
  s.db.from = (t) => { if (t !== "apply_cart") return from(t); const q = { then: (ok) => Promise.resolve({ data: null, error: { code: "PGRST205", message: "Could not find the table" } }).then(ok) }; return new Proxy(q, { get: (o, k) => (k === "then" ? o.then : () => new Proxy(q, { get: (o2, k2) => (k2 === "then" ? o2.then : () => s.db.from(t)) })) }); };
  const r = await s.call("GET", "/");
  assert.deepEqual([r.status, r.body.error.code], [503, "not_ready"]);
});

test("with the real search file: supported, LinkedIn, and closed by the next daily file", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "cart-test-"));
  closers.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const list = [
    { title: "Engineer", company: "Acme", city: "Pune", country: "IN", source: "greenhouse", posted: NOW / 1000 - 9e4, dup: "https://dup.example/1" },
    { title: "Analyst", company: "Beta", city: "Pune", country: "IN", source: "linkedin", posted: NOW / 1000 - 9e4 },
    { title: "Tester", company: "Gamma", city: "Pune", country: "IN", source: "icims", posted: NOW / 1000 - 9e4 },
  ];
  const pack = (jobs, version) => {
    const file = `search-${version}.sqlite.gz`;
    const gz = gzipSync(readFileSync(writeJobsFile(path.join(root, `${version}.sqlite`), jobs, { version })));
    return { file, gz, manifest: { schema: 1, file, built_at: null, sha256: createHash("sha256").update(gz).digest("hex") } };
  };
  let rel = pack(list, "20261230T1709Z");
  const source = {
    async assets() { return new Map([[MANIFEST, { id: 1 }], [rel.file, { id: 2, digest: `sha256:${rel.manifest.sha256}` }]]); },
    async open(a) { return Readable.from([a.id === 1 ? Buffer.from(JSON.stringify(rel.manifest)) : rel.gz]); },
  };
  const index = createJobsIndex({ source, dir: path.join(root, "live"), log: { log() {}, warn() {}, error() {} }, autoApply: ["greenhouse", "workday"] });
  closers.unshift(() => index.stop());
  await index.refresh();
  const s = await site({ index });
  const url = (c, n) => `https://boards.example-ats.com/${c}/jobs/${7_000_000_000 + n}`;
  const { body } = await s.call("POST", "/items", { body: { keys: [keyOf(url("acme", 1)), keyOf(url("beta", 2)), keyOf(url("gamma", 3))] } });
  assert.deepEqual([body.added.map((i) => i.title), body.skipped.map((x) => x.code)], [["Engineer"], ["unsupported_board", "unsupported_board"]]);
  assert.equal((await s.call("POST", `/items/${keyOf("https://dup.example/1")}`)).body.count, 1, "a hidden duplicate is the same job");
  rel = pack([{ ...list[1] }, { ...list[2] }], "20261231T1709Z");
  await index.refresh();
  const after = (await s.call("GET", "")).body;
  assert.deepEqual([after.ready, after.items[0].reason], [0, "closed"]);
});

// the same list as test_successfactors_jobs_the_crawler_read_as_rss in the applier's test_cart_batches.py
const RSS = {
  "https://jobs.sap.test/job/Bangalore-Accountant-560066/1234567802/": true,
  "https://jobs.scotia.test/job/Toronto-Analyst-ON-M5H1H1/593847217/?feedId=1": true,
  "https://careers.zurich.test/zurich/job/Pune-Actuary/1187654301/": true,
  "https://career5.successfactors.eu/career?company=acme&career_job_req_id=77": true,
  "https://acme.jobs2web.com/x/9": true,
  "https://acme.teamtailor.com/jobs/5512345-accountant": false,
  "https://firm.test/job/senior-accountant/": false,
  "https://firm.test/job/accountant/12345": false,
  "https://successfactors.com.firm.test/jobs/1": false,
  "https://firm.test/jobs?next=https://acme.successfactors.com/x": false,
};
test("SuccessFactors jobs read as rss can be added, other feeds and the boards that only hand back can not", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "cart-rss-"));
  closers.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const jobs = [...Object.keys(RSS).map((url, i) => ({ url, title: `Job ${i}`, company: `C${i}`, city: "Pune", country: "IN", source: "rss", posted: 1 })),
    ...["tcs", "infosys", "cognizant", "successfactors"].map((source) => ({ title: source, company: source, city: "Pune", country: "IN", source, posted: 1 }))];
  const file = writeJobsFile(path.join(root, "a.sqlite"), jobs);
  const live = async (env) => {
    const index = jobsIndexFromEnv({ JOBS_SEARCH_ENABLED: "1", JOBS_SEARCH_FILE: file, JOBS_SEARCH_DIR: mkdtempSync(path.join(root, "live-")), ...env }, { log() {}, warn() {}, error() {} });
    closers.unshift(() => index.stop());
    await index.refresh();
    return index;
  };
  const index = await live();
  const found = (await index.current().reader.call("search", { auto_apply: true })).jobs.map((j) => j.title).sort();
  const want = [...Object.values(RSS).flatMap((ok, i) => (ok ? [`Job ${i}`] : [])), "successfactors"].sort();
  assert.deepEqual(found, want);
  const facet = (await index.current().reader.call("facets", {})).facets.auto_apply[0].count;
  assert.equal(facet, want.length);
  const s = await site({ index });
  const { body } = await s.call("POST", "/items", { body: { keys: Object.keys(RSS).map(keyOf) } });
  assert.deepEqual(body.added.map((i) => i.url).sort(), Object.keys(RSS).filter((u) => RSS[u]).sort());
  assert.ok(body.skipped.every((x) => x.code === "unsupported_board"));
  const paused = await live({ JOBS_AUTO_APPLY_SOURCES: "greenhouse" });
  assert.equal((await paused.current().reader.call("search", { auto_apply: true })).total, 0, "SuccessFactors taken off the list: its rss jobs too");
});

test("runs from the cart are not restarted with other jobs; normal runs are as before", async () => {
  const cart = { id: "b", status: "finished_partial", credits_total: 5, credits_used: 1, rate_paise: 3000, closed_reason: "cart_done", cart_request: "r" };
  const normal = { ...cart, cart_request: null, closed_reason: "idle" };
  assert.equal(retriggerFor(cart), null);
  assert.equal(canRestart(cart), false);
  assert.deepEqual([batchState(cart).label, !!batchState(cart).why], ["Finished", true]);
  await assert.rejects(restartBatch({ batch: cart }), (e) => e.status === 409 && e.code === "cart_batch");
  assert.equal(retriggerFor(normal).remaining, 4);
  assert.equal(canRestart(normal), true);
  assert.equal(batchState(normal).label, "Stopped early");
  const db = createFakeDb({ aa_profiles: [ready(ANN)], aa_batches: [{ id: "n1", user_id: ANN, status: "shortlisting" }] });
  let sent;
  db.rpc = async (name, args) => { sent = { name, args }; return { data: { ok: true, batch_id: "n1" }, error: null }; };
  await startBatch({ db, getUserPlan: async () => "pro", userId: ANN, body: { size: 25 }, now: NOW });
  assert.equal(sent.name, "aa_wallet_start_batch");
  assert.ok(!("p_request" in sent.args) && !("p_keys" in sent.args));
});
