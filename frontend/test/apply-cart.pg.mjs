/**
 * The Auto Apply cart on a real Postgres 17 that this script makes, uses and deletes: sql/84 twice, simultaneous starts, balance, closed
 * jobs, other users, and what the browser roles may do. Not part of `npm test`: it needs two packages the site does not.
 *
 *   npm install --prefix <any empty folder> embedded-postgres@17.12.0-beta.19 pg
 *   PG_MODULES=<that folder> node test/apply-cart.pg.mjs [path of the AutoJobApplier repo]
 *
 * With the second path it also runs cloud_hunter/saas/tests/test_cart_pg.py (scheduler, claim, charge) on the same database.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { addToCart, quoteCart, readCart, startCart } from "../lib/applyCart.js";
import { REQUIRED_QUESTIONS } from "../lib/autoapply/profileGate.js";
import { keyOf } from "./fixtures/jobsFile.mjs";

if (!process.env.PG_MODULES) { console.error("Set PG_MODULES, see the top of this file."); process.exit(2); }
const need = createRequire(path.join(path.resolve(process.env.PG_MODULES), "x.js"));
const { default: Embedded } = await import(pathToFileURL(need.resolve("embedded-postgres")).href);
const { Client, types } = need("pg");
types.setTypeParser(20, Number);                                            // the types PostgREST gives: numbers and text
types.setTypeParser(1184, (v) => new Date(v).toISOString());

const SQL = new URL("../../sql/", import.meta.url);
const FILES = readdirSync(SQL);
const sqlFile = (n) => readFileSync(new URL(FILES.find((f) => f.startsWith(`${n}_`)), SQL), "utf8");
// what Supabase brings: roles, its default grants (everything to the browser roles unless revoked), auth, storage, realtime
const SUPABASE = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE aa_worker NOLOGIN;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, aa_worker;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA extensions; GRANT USAGE ON SCHEMA extensions TO PUBLIC;
CREATE SCHEMA storage; CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
CREATE PUBLICATION supabase_realtime;
CREATE TABLE public.profiles (id uuid PRIMARY KEY, email text, country text);`;
// the earlier files that make or change the Auto Apply tables and functions
const BEFORE = ["06", "20", "21", "22", "23", "24", "25", "26", "27", "27b", "28", "40", "41", "43", "45", "47", "53", "55", "56", "57", "58", "61", "62", "63", "64", "65", "68", "72", "75", "76", "77"];

const dir = mkdtempSync(path.join(tmpdir(), "cart-pg-"));
const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const password = randomBytes(12).toString("hex");
const server = new Embedded({ databaseDir: path.join(dir, "data"), port, user: "postgres", password, persistent: true, initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], onLog() {}, onError() {} });
const clients = [];
async function connect(role) {
  const c = new Client({ host: "127.0.0.1", port, user: "postgres", password, database: "postgres" });
  await c.connect();
  clients.push(c);
  if (role) await c.query(`SET ROLE ${role}`);
  return c;
}

/** The part of supabase-js the cart uses, as the service role, over one connection (one statement at a time). */
function client(conn) {
  let last = Promise.resolve();
  const c = { query: (...a) => { const r = last.then(() => conn.query(...a)); last = r.catch(() => {}); return r; } };
  const id = (s) => s.split(",").map((x) => (x.trim() === "*" ? "*" : `"${x.trim()}"`)).join(", ");
  const from = (table) => {
    const q = { cols: "*", where: [], args: [], order: [], tail: "", one: false, op: "select" };
    const arg = (v) => `$${q.args.push(v)}`;
    const run = async () => {
      let sql;
      if (q.op === "upsert") {
        const cols = Object.keys(q.rows[0]);
        sql = `INSERT INTO public.${table} (${id(cols.join())}) VALUES ${q.rows.map((r) => `(${cols.map((k) => arg(r[k])).join()})`).join()} ON CONFLICT (${id(q.conflict)}) DO NOTHING`;
      } else sql = `${q.op === "delete" ? "DELETE" : `SELECT ${id(q.cols)}`} FROM public.${table}${q.where.length ? ` WHERE ${q.where.join(" AND ")}` : ""}${q.order.length ? ` ORDER BY ${q.order.join()}` : ""}${q.tail}`;
      try {
        const { rows } = await c.query(sql, q.args);
        return { data: q.one ? rows[0] || null : rows, error: null };
      } catch (error) { return { data: null, error }; }
    };
    const b = {
      select: (cols = "*") => { q.cols = cols; return b; },
      eq: (k, v) => { q.where.push(`"${k}" = ${arg(v)}`); return b; },
      in: (k, v) => { q.where.push(`"${k}"::text = ANY(${arg(v)}::text[])`); return b; },
      not: (k, op, v) => { assert.deepEqual([op, v], ["is", null]); q.where.push(`"${k}" IS NOT NULL`); return b; },
      gte: (k, v) => { q.where.push(`"${k}" >= ${arg(v)}`); return b; },
      order: (k, o) => { q.order.push(`"${k}"${o?.ascending === false ? " DESC" : ""}`); return b; },
      limit: (n) => { q.tail = ` LIMIT ${n}`; return b; },
      range: (a, z) => { q.tail = ` OFFSET ${a} LIMIT ${z - a + 1}`; return b; },
      maybeSingle: () => { q.one = true; return b; },
      upsert: (rows, o) => Object.assign(q, { op: "upsert", rows, conflict: o.onConflict }) && b,
      delete: () => { q.op = "delete"; return b; },
      then: (ok, no) => run().then(ok, no),
    };
    return b;
  };
  const rpc = async (name, a) => {
    const keys = Object.keys(a);
    try {
      const { rows } = await c.query(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`, Object.values(a));
      return { data: rows[0].r, error: null };
    } catch (error) { return { data: null, error }; }
  };
  return { from, rpc };
}

const RATES = [3000, 3000, 7, 90];
const START = "SELECT public.aa_wallet_start_batch_cart($1, $2, $3, $4, $5, $6, $7) AS r";
const start = async (c, user, request, keys) => (await c.query(START, [user, request, keys, ...RATES])).rows[0].r;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const live = new Map();
let n = 0;
const job = (over = {}) => {
  const url = `https://boards.greenhouse.io/acme${++n}/jobs/${n}`;
  const j = { key: keyOf(url), url, title: `Engineer ${n}`, company: `Acme ${n}`, company_slug: `acme-${n}`, location: "Pune, India", country: "IN", source: "greenhouse", auto_apply: true, posted_at: "2026-12-20T00:00:00.000Z", date_is_exact: true, ...over };
  live.set(j.key, j);
  return j;
};
const ask = async (keys) => keys.map((k) => live.get(k) || null);
const planGate = { requiresActivePlan: async () => ({ ok: true }) };

async function main() {
  await server.initialise();
  await server.start();
  const admin = await connect();
  const one = async (sql, args) => Object.values((await admin.query(sql, args)).rows[0])[0];
  console.log("Postgres", await one("SHOW server_version"));
  await admin.query(SUPABASE);
  for (const f of BEFORE) await admin.query(sqlFile(f)).catch((e) => { throw new Error(`sql/${f}: ${e.message}`); });
  const shape = async () => (await admin.query(`SELECT table_name, column_name, data_type, column_default FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL SELECT tablename, indexname, indexdef, NULL FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid), NULL FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    UNION ALL SELECT table_name, grantee, privilege_type, NULL FROM information_schema.role_table_grants WHERE table_schema = 'public' ORDER BY 1, 2, 3`)).rows;

  let users = 0;
  /** A user who is set up, with money and jobs in the cart. */
  async function person(balance, jobs = 0) {
    const user = uuid(++users);
    await admin.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [user, `u${users}@mail.test`]);
    await admin.query(`INSERT INTO public.aa_profiles (user_id, consent_at, onboarding_done, resume_path, apply_alias, prefs, profile) VALUES ($1, now(), true, 'r.pdf', $2, '{"apply_country": "IN"}', $3)`,
      [user, `u${users}`, { name: "Ann Example", phone: "+911", location: "Pune", education: [{ school: "S" }] }]);
    for (const q of Object.keys(REQUIRED_QUESTIONS)) await admin.query("INSERT INTO public.aa_answers (user_id, question_key, answer) VALUES ($1, $2, $3)", [user, q, q === "facts.currently_employed" ? "No" : "1"]);
    if (balance) await admin.query("SELECT public.aa_wallet_topup($1, $2, $3, $4)", [user, `o${users}`, `p${users}`, balance]);
    const keys = Array.from({ length: jobs }, () => job().key);
    if (jobs) { const r = await addToCart({ db: site, ask, userId: user, keys }); assert.equal(r.added.length, jobs, JSON.stringify(r.skipped)); }
    return { user, keys };
  }
  const state = async (user) => (await admin.query(`SELECT (SELECT count(*) FROM public.aa_batches WHERE user_id = $1) AS batches, (SELECT count(*) FROM public.aa_batch_jobs WHERE user_id = $1) AS jobs,
    (SELECT count(*) FROM public.apply_cart WHERE user_id = $1) AS cart, balance_paise AS balance, held_paise AS held FROM public.aa_wallets WHERE user_id = $1`, [user])).rows[0];
  let site;
  const check = async (name, fn) => { await fn(); console.log("ok  ", name); };

  await check("sql/84 applies, and a second time changes nothing", async () => {
    await admin.query(sqlFile("84"));
    const first = await shape();
    await admin.query(sqlFile("84"));
    assert.deepEqual(await shape(), first);
    assert.ok(first.some((r) => r.column_name === "cart_request"));
  });
  const [s1, s2] = [await connect("service_role"), await connect("service_role")];
  site = client(s1);
  const site2 = client(s2);
  const beat = (stats) => admin.query("INSERT INTO public.aa_health (component, last_seen, status, stats) VALUES ('scheduler', now(), 'ok', $1) ON CONFLICT (component) DO UPDATE SET last_seen = now(), stats = EXCLUDED.stats", [stats]);

  /** Both starts really overlap: the first holds its transaction open until the second waits for the wallet row. */
  async function together(user, a, b) {
    await s1.query("BEGIN");
    const first = await start(s1, user, ...a);
    const pid = (await s2.query("SELECT pg_backend_pid() AS p")).rows[0].p;
    const second = start(s2, user, ...b);
    for (let i = 0; ; i++) {
      if (await one("SELECT cardinality(pg_blocking_pids($1))", [pid])) break;
      assert.ok(i < 200, "the second start did not wait");
      await new Promise((r) => setTimeout(r, 10));
    }
    await s1.query("COMMIT");
    return [first, await second];
  }
  await check("two starts at the same moment, same request: one batch, both get it", async () => {
    const { user, keys } = await person(100_000, 3);
    const [a, b] = await together(user, ["r".repeat(32), keys], ["r".repeat(32), keys]);
    assert.deepEqual([a.ok, a.jobs, b.ok, b.already, b.batch_id], [true, 3, true, true, a.batch_id]);
    assert.deepEqual(await state(user), { batches: 1, jobs: 3, cart: 0, balance: 100_000, held: 0 });
    const row = (await admin.query("SELECT status, credits_total, credits_used, rate_paise, cart_request, titles FROM public.aa_batches WHERE id = $1", [a.batch_id])).rows[0];
    assert.deepEqual([row.credits_total, row.credits_used, row.rate_paise, row.cart_request], [3, 0, 3000, "r".repeat(32)]);
  });
  await check("two starts at the same moment, different requests: the second finds an empty or changed cart", async () => {
    const { user, keys } = await person(100_000, 3);
    const [a, b] = await together(user, ["a".repeat(32), keys], ["b".repeat(32), keys]);
    assert.deepEqual([a.ok, b.ok, b.reason], [true, false, "cart_empty"]);
    assert.equal((await state(user)).batches, 1);
    const p = await person(100_000, 3);
    const [c, d] = await together(p.user, ["a".repeat(32), p.keys.slice(0, 2)], ["b".repeat(32), p.keys]);
    assert.deepEqual([c.ok, d.ok, d.reason], [true, false, "cart_changed"]);
    assert.deepEqual(await state(p.user), { batches: 1, jobs: 2, cart: 1, balance: 100_000, held: 0 });
  });
  await check("30 rounds of ten starts at once (site code, no fixed order): never two batches", async () => {
    await beat({ cart_ready: 1, interval_s: 300 });
    const pool = [site, site2, ...(await Promise.all(Array.from({ length: 8 }, () => connect("service_role")))).map(client)];
    for (let round = 0; round < 30; round++) {
      const { user } = await person(100_000, 2);
      const q = await quoteCart({ db: site, ask, env: {}, planGate, userId: user });
      assert.equal(q.can_start, true, JSON.stringify([q.blockers, q.missing]));
      const got = await Promise.all(pool.map((db) => startCart({ db, ask, planGate, userId: user, requestId: q.request_id, jobs: 2 })));
      assert.equal(new Set(got.map((g) => g.batch.id)).size, 1);
      assert.equal(got.filter((g) => !g.already).length, 1);
      assert.deepEqual(await state(user), { batches: 1, jobs: 2, cart: 0, balance: 100_000, held: 0 });
    }
  });
  await check("no start without the scheduler's word", async () => {
    const { user } = await person(100_000, 1);
    await beat({ interval_s: 300 });
    const { version } = await readCart({ db: site, ask, userId: user });
    await assert.rejects(startCart({ db: site, ask, planGate, userId: user, requestId: version }), (e) => e.code === "applier_not_ready");
    assert.equal((await state(user)).batches, 0);
    await beat({ cart_ready: 1, interval_s: 300 });
  });
  await check("one paisa short: nothing starts, the cart stays", async () => {
    const { user, keys } = await person(8999, 3);
    const r = await start(s1, user, "r".repeat(32), keys);
    assert.deepEqual([r.ok, r.reason, r.needed_paise, r.shortfall_paise], [false, "insufficient_balance", 9000, 1]);
    assert.deepEqual(await state(user), { batches: 0, jobs: 0, cart: 3, balance: 8999, held: 0 });
    const poor = await person(0, 1);                                        // no wallet row yet
    assert.equal((await start(s1, poor.user, "r".repeat(32), poor.keys)).reason, "insufficient_balance");
  });
  await check("a job that closes between the quote and the start is left out and not counted", async () => {
    const { user, keys } = await person(6000, 3);                           // enough for the two that are left
    const { version } = await readCart({ db: site, ask, userId: user });
    live.delete(keys[1]);
    const r = await startCart({ db: site, ask, planGate, userId: user, requestId: version, jobs: 3 });
    assert.deepEqual([r.started, r.left.map((i) => [i.key, i.reason])], [2, [[keys[1], "closed"]]]);
    assert.deepEqual(await state(user), { batches: 1, jobs: 2, cart: 1, balance: 6000, held: 0 });
  });
  await check("another user's jobs, cart and request are out of reach", async () => {
    const [ann, bob] = [await person(100_000, 2), await person(100_000, 1)];
    assert.equal((await start(s1, bob.user, "r".repeat(32), ann.keys)).reason, "cart_empty");
    assert.equal((await start(s1, bob.user, "r".repeat(32), [...bob.keys, ...ann.keys])).reason, "cart_changed");
    const [a, b] = [await start(s1, ann.user, "s".repeat(32), ann.keys), await start(s1, bob.user, "s".repeat(32), bob.keys)];
    assert.ok(a.ok && b.ok && !b.already && a.batch_id !== b.batch_id, "the same request text of two users is two batches");
    assert.deepEqual([(await state(ann.user)).jobs, (await state(bob.user)).jobs], [2, 1]);
    assert.equal((await start(s1, bob.user, "short", bob.keys)).reason, "bad_request");
  });
  await check("the browser roles can neither read, write nor start", async () => {
    const { user, keys } = await person(100_000, 1);
    for (const role of ["anon", "authenticated", "aa_worker"]) {
      const c = await connect(role);
      await c.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]);
      const denied = (sql, args) => assert.rejects(c.query(sql, args), (e) => e.code === "42501", `${role}: ${sql}`);
      for (const t of ["apply_cart", "aa_batch_jobs"]) for (const sql of [`SELECT * FROM public.${t}`, `DELETE FROM public.${t}`, `UPDATE public.${t} SET title = 'x'`, `INSERT INTO public.${t} (user_id) VALUES ('${user}')`, `TRUNCATE public.${t}`]) await denied(sql);
      await denied(START, [user, "r".repeat(32), keys, ...RATES]);
      await denied("SELECT public.aa_wallet_start_batch_core($1, 1, 1, 1, 7, '{}'::text[], 90, 1)", [user]);
    }
    assert.equal((await state(user)).cart, 1);
  });
  await check("deleting the account removes the cart and its runs", async () => {
    const { user, keys } = await person(100_000, 2);
    await start(s1, user, "r".repeat(32), keys.slice(0, 1));
    await admin.query("DELETE FROM auth.users WHERE id = $1", [user]);
    assert.equal(await one("SELECT (SELECT count(*) FROM public.apply_cart WHERE user_id = $1) + (SELECT count(*) FROM public.aa_batch_jobs WHERE user_id = $1)", [user]), 0);
  });

  const applier = process.argv[2];
  if (!applier) return;
  await admin.query("DELETE FROM auth.users");
  const code = await new Promise((r) => spawn("python", ["-m", "pytest", "cloud_hunter/saas/tests/test_cart_pg.py", "-q", "-p", "no:cacheprovider"], {
    cwd: path.resolve(applier), stdio: "inherit", env: { ...process.env, PYTHONPATH: ".", AA_TEST_PG_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres` },
  }).on("exit", r));
  assert.equal(code, 0, "test_cart_pg.py");
}

let failed = null;
try { await main(); } catch (e) { failed = e; }
for (const c of clients) await c.end().catch(() => {});
await server.stop().catch(() => {});
for (let i = 0; ; i++) {                                                    // Windows: the server's children let go of the files a little later
  try { rmSync(dir, { recursive: true, force: true }); break; } catch (e) { if (i > 60) { console.error(`Delete ${dir} by hand: ${e.message}`); break; } }
  await new Promise((r) => setTimeout(r, 500));
}
if (failed) console.error("FAILED", failed); else console.log("all ok");
process.exitCode = failed ? 1 : 0;
