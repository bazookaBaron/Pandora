/**
 * Worker broker (routes/workerBroker.js) against an in-memory db. Run: npm run test:autoapply
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";

import { createWorkerBroker, encryptDsn, decryptDsn, sha256Hex, hashEquals, loadBrokerKey } from "../routes/workerBroker.js";
import { encryptSecret, decryptSecret } from "../lib/autoapply/vault.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const BROKER_KEY_B64 = crypto.randomBytes(32).toString("base64");
const VAULT_KEY = crypto.randomBytes(32);
const KEY = loadBrokerKey(BROKER_KEY_B64);
const U1 = "eeeeeeee-0000-4000-8000-000000000001";
const tok = () => crypto.randomBytes(32).toString("base64url");
const vault = {
  encryptSecret: (p, u, h) => encryptSecret(p, u, h, { key: VAULT_KEY }),
  decryptSecret: (b, u, h) => decryptSecret(b, u, h, { key: VAULT_KEY }),
};

let db, server, base, logs;
const env = { AA_BROKER_KEY: BROKER_KEY_B64 };

function launchRow({ status = "starting", createdAgoMs = 60_000, used = false, token = tok(), id = crypto.randomUUID() } = {}) {
  const created = new Date(Date.now() - createdAgoMs);
  return {
    token,
    row: {
      id,
      worker_id: `vast-${id.replace(/-/g, "").slice(0, 8)}`,
      bootstrap_hash: sha256Hex(token),
      bootstrap_used_at: used ? new Date().toISOString() : null,
      worker_token_hash: sha256Hex(tok()),
      db_dsn_enc: encryptDsn(`postgresql://aa_worker.ref:pw-main@pooler:5432/postgres#${id}`, id, KEY),
      mail_dsn_enc: encryptDsn(`postgresql://aa_worker.ref:pw-mail@pooler:5432/postgres#${id}`, id, KEY),
      status,
      created_at: created.toISOString(),
      expires_at: new Date(created.getTime() + 12 * 3600_000).toISOString(),
    },
  };
}

before(async () => {
  db = createFakeDb({});
  logs = [];
  const app = express();
  app.use("/w", createWorkerBroker({ db, env, vault, log: (l) => logs.push(l), limits: { bootstrapPer10Min: 1000, ipPerMin: 10000, launchPerMin: 10000 } }));
  await new Promise((r) => (server = app.listen(0, "127.0.0.1", r)));
  base = `http://127.0.0.1:${server.address().port}/w`;
});
after(() => server && server.close());

async function post(path, body, headers = {}) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}

/** A task claimed by this worker just now, plus a claim token issued for it (status then set to `status`). */
async function claimedWithToken(row, auth, { status = "running", user_id = U1, tenant_host = "acme.myworkdayjobs.com", slot = 1 } = {}) {
  const t = { id: crypto.randomUUID(), user_id, tenant_host, status: "claimed", claimed_by: `${row.worker_id}-${slot}`, claimed_at: new Date().toISOString(), lease_until: new Date(Date.now() + 600000).toISOString() };
  db.rows("aa_tasks").push(t);
  const r = await post("/claim-token", { task_id: t.id }, auth);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  t.status = status;
  return { t, ct: r.body.claim_token };
}

async function bootstrapped(opts = {}) {
  const { token, row } = launchRow(opts);
  db.rows("aa_worker_launches").push(row);
  const r = await post("/bootstrap", { launch_id: row.id, token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { row, wt: r.body.worker_token, auth: { authorization: `Bearer ${r.body.worker_token}` }, res: r.body };
}

test("dsn crypto: round trip, AAD bound to the launch id, v1 format", () => {
  const id = crypto.randomUUID();
  const blob = encryptDsn("postgresql://x", id, KEY);
  assert.match(blob, /^v1:/);
  assert.equal(decryptDsn(blob, id, KEY), "postgresql://x");
  assert.throws(() => decryptDsn(blob, crypto.randomUUID(), KEY), (e) => e.code === "decrypt_failed");
  assert.throws(() => decryptDsn(blob.slice(3), id, KEY), (e) => e.code === "decrypt_failed");
  assert.equal(hashEquals(sha256Hex("a"), sha256Hex("a")), true);
  assert.equal(hashEquals(sha256Hex("a"), sha256Hex("b")), false);
  assert.equal(hashEquals("zz", sha256Hex("b")), false);
});

test("bootstrap: one-time, returns DSNs + worker token, sets running and a new token hash", async () => {
  const { row, res, wt } = await bootstrapped();
  assert.equal(res.worker_id, row.worker_id);
  assert.match(res.db_url, /pw-main/);
  assert.match(res.mail_db_url, /pw-mail/);
  assert.equal(res.expires_at, row.expires_at);
  const stored = db.rows("aa_worker_launches").find((r) => r.id === row.id);
  assert.equal(stored.status, "running");
  assert.ok(stored.bootstrap_used_at);
  assert.equal(stored.worker_token_hash, sha256Hex(wt));
  // logs never carry secrets
  const all = logs.join("\n");
  assert.ok(!all.includes("pw-main") && !all.includes(wt));
});

test("bootstrap rejects: reuse, wrong token, unknown launch, too old, not starting, bad input", async () => {
  const { token, row } = launchRow();
  db.rows("aa_worker_launches").push(row);
  assert.equal((await post("/bootstrap", { launch_id: row.id, token: tok() })).status, 401, "hash mismatch");
  assert.equal((await post("/bootstrap", { launch_id: row.id, token })).status, 200);
  assert.equal((await post("/bootstrap", { launch_id: row.id, token })).status, 401, "second use");
  assert.equal((await post("/bootstrap", { launch_id: crypto.randomUUID(), token })).status, 401, "unknown");
  const old = launchRow({ createdAgoMs: 21 * 60_000 });
  db.rows("aa_worker_launches").push(old.row);
  assert.equal((await post("/bootstrap", { launch_id: old.row.id, token: old.token })).status, 401, "older than 20 min");
  const stopped = launchRow({ status: "stopped" });
  db.rows("aa_worker_launches").push(stopped.row);
  assert.equal((await post("/bootstrap", { launch_id: stopped.row.id, token: stopped.token })).status, 401, "not starting");
  assert.equal((await post("/bootstrap", { launch_id: "x", token: "y" })).status, 401);
  assert.equal((await post("/bootstrap", "not json")).status, 400);
  assert.equal((await post("/bootstrap", { launch_id: row.id, token, pad: "x".repeat(20000) })).status, 413);
});

test("bearer auth: missing / wrong token / stopped / expired launch -> 401", async () => {
  const { row, auth } = await bootstrapped();
  assert.equal((await post("/heartbeat", { idle: true, active: 0 })).status, 401);
  assert.equal((await post("/heartbeat", { idle: true, active: 0 }, { authorization: `Bearer ${tok()}` })).status, 401);
  assert.deepEqual((await post("/heartbeat", { idle: false, active: 2 }, auth)).body, { ok: true, stop: false });
  const stored = db.rows("aa_worker_launches").find((r) => r.id === row.id);
  stored.status = "stopping";
  assert.deepEqual((await post("/heartbeat", { idle: true, active: 0 }, auth)).body, { ok: true, stop: true });
  stored.status = "stopped";
  assert.equal((await post("/heartbeat", { idle: true, active: 0 }, auth)).status, 401);
  stored.status = "running";
  stored.expires_at = new Date(Date.now() - 1000).toISOString();
  assert.equal((await post("/heartbeat", { idle: true, active: 0 }, auth)).status, 401);
});

test("heartbeat: a db_unreachable report is stored once as boot_failed_reason; unknown reasons are 400", async () => {
  const { row, auth } = await bootstrapped();
  const stored = db.rows("aa_worker_launches").find((r) => r.id === row.id);
  assert.equal((await post("/heartbeat", { idle: true, active: 0, reason: "nope" }, auth)).status, 400);
  assert.deepEqual((await post("/heartbeat", { idle: true, active: 0, reason: "db_unreachable", detail: "OperationalError pooler.example.com:5432" }, auth)).body, { ok: true, stop: false });
  assert.equal(stored.boot_failed_reason, "db_unreachable: OperationalError pooler.example.com:5432");
  await post("/heartbeat", { idle: true, active: 0, reason: "db_unreachable", detail: "second" }, auth);
  assert.equal(stored.boot_failed_reason, "db_unreachable: OperationalError pooler.example.com:5432", "first reason wins");
});

test("task-assets: only for this worker's in-flight task; signed resume + proof upload", async () => {
  const { row, auth } = await bootstrapped();
  const { t, ct } = await claimedWithToken(row, auth, { slot: 2 });
  const other = { id: crypto.randomUUID(), user_id: U1, tenant_host: "acme.myworkdayjobs.com", status: "running", claimed_by: "vast-ffffffff-1" };
  const done = { ...t, id: crypto.randomUUID(), status: "applied" };
  db.rows("aa_tasks").push(other, done);
  db.rows("aa_profiles").push({ user_id: U1, resume_path: `${U1}/resume.pdf` });
  const r = await post("/task-assets", { task_id: t.id, claim_token: ct }, auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.resume.filename, "resume.pdf");
  assert.match(r.body.resume.url, /aa-resumes/);
  assert.equal(r.body.proof.path, `${U1}/${t.id}.jpg`);
  assert.ok(r.body.proof.upload_url && r.body.proof.token);
  const sign = db.storage.calls.find((c) => c.op === "sign" && c.bucket === "aa-resumes");
  assert.equal(sign.expiresIn, 1800);
  assert.equal((await post("/task-assets", { task_id: other.id, claim_token: ct }, auth)).status, 403);
  assert.equal((await post("/task-assets", { task_id: done.id, claim_token: ct }, auth)).status, 403);
  assert.equal((await post("/task-assets", { task_id: "nope" }, auth)).status, 400);
});

test("portal-secret / portal-account: vault round trip scoped to task user + tenant", async () => {
  const { row, auth } = await bootstrapped();
  const host = "beta.greenhouse.io";
  const { t, ct } = await claimedWithToken(row, auth, { status: "submitting", tenant_host: host });
  const c = { claim_token: ct };
  assert.deepEqual((await post("/portal-secret", { task_id: t.id, ...c }, auth)).body, { none: true });
  assert.equal((await post("/portal-account", { task_id: t.id, login_email: "bad", password: "x", ...c }, auth)).status, 400);
  assert.equal((await post("/portal-account", { task_id: t.id, login_email: "a@b.co", password: "s3cret!", status: "weird", ...c }, auth)).status, 400);
  assert.deepEqual((await post("/portal-account", { task_id: t.id, login_email: "a@b.co", password: "s3cret!", status: "pending_verify", ...c }, auth)).body, { ok: true });
  const acct = db.rows("aa_portal_accounts").find((a) => a.user_id === U1 && a.tenant_host === host);
  assert.ok(acct && acct.secret_ciphertext && !acct.secret_ciphertext.includes("s3cret"));
  assert.equal(acct.status, "pending_verify");
  assert.deepEqual((await post("/portal-secret", { task_id: t.id, ...c }, auth)).body, { login_email: "a@b.co", password: "s3cret!" });
  assert.ok(!logs.join("\n").includes("s3cret"));
  assert.ok(!logs.join("\n").includes(ct), "claim token never logged");
  const stored = db.rows("aa_task_claim_tokens").find((r) => r.task_id === t.id);
  assert.equal(stored.token_hash, sha256Hex(ct), "only the hash is stored");
});

// ── H3: per-claim token ───────────────────────────────────────────────────
test("claim token: valid token works on /portal-secret and /task-assets", async () => {
  const { row, auth } = await bootstrapped();
  const { t, ct } = await claimedWithToken(row, auth, { tenant_host: "gamma.myworkdayjobs.com" });
  assert.equal((await post("/portal-secret", { task_id: t.id, claim_token: ct }, auth)).status, 200);
  assert.equal((await post("/task-assets", { task_id: t.id, claim_token: ct }, auth)).status, 200);
});

test("claim token: missing or wrong token -> 403 (secure default, no legacy flag)", async () => {
  const { row, auth } = await bootstrapped();
  const { t } = await claimedWithToken(row, auth);
  for (const path of ["/portal-secret", "/task-assets", "/task-user", "/task-answers", "/otp"]) {
    const extra = path === "/otp" ? { since: new Date(Date.now() - 60000).toISOString() } : {};
    const miss = await post(path, { task_id: t.id, ...extra }, auth);
    assert.equal(miss.status, 403, `${path} missing`);
    assert.equal(miss.body.error.code, "bad_claim_token");
    assert.equal((await post(path, { task_id: t.id, claim_token: tok(), ...extra }, auth)).status, 403, `${path} wrong`);
    assert.equal((await post(path, { task_id: t.id, claim_token: "short", ...extra }, auth)).status, 403, `${path} malformed`);
  }
  assert.equal((await post("/portal-account", { task_id: t.id, login_email: "a@b.co", password: "x1" }, auth)).status, 403);
});

test("claim token: a token for another task -> 403", async () => {
  const { row, auth } = await bootstrapped();
  const a = await claimedWithToken(row, auth, { slot: 1 });
  const b = await claimedWithToken(row, auth, { slot: 2 });
  assert.equal((await post("/portal-secret", { task_id: b.t.id, claim_token: a.ct }, auth)).status, 403);
  assert.equal((await post("/task-assets", { task_id: a.t.id, claim_token: b.ct }, auth)).status, 403);
});

test("claim token: expired lease -> 403", async () => {
  const { row, auth } = await bootstrapped();
  const { t, ct } = await claimedWithToken(row, auth);
  t.lease_until = new Date(Date.now() - 1000).toISOString();
  assert.equal((await post("/portal-secret", { task_id: t.id, claim_token: ct }, auth)).status, 403);
  assert.equal((await post("/task-assets", { task_id: t.id, claim_token: ct }, auth)).status, 403);
  assert.equal((await post("/portal-account", { task_id: t.id, login_email: "a@b.co", password: "x1", claim_token: ct }, auth)).status, 403);
});

test("claim token: re-claimed row (claimed_by / claimed_at changed in the DB) invalidates it; a hijacker gets no new one", async () => {
  const A = await bootstrapped();
  const B = await bootstrapped();
  const { t, ct } = await claimedWithToken(A.row, A.auth);
  // B rewrites the row through its DB login: claimed_by = B, fresh claimed_at, live lease, status 'claimed'
  Object.assign(t, { claimed_by: `${B.row.worker_id}-1`, claimed_at: new Date().toISOString(), status: "claimed" });
  const hij = await post("/claim-token", { task_id: t.id }, B.auth);
  assert.equal(hij.status, 409, "A's token is live");
  assert.equal(hij.body.error.code, "claim_held");
  assert.equal((await post("/portal-secret", { task_id: t.id, claim_token: ct }, B.auth)).status, 403, "A's token is not B's");
  // and A's own token no longer matches the rewritten claim either
  Object.assign(t, { claimed_by: `${A.row.worker_id}-1` });
  assert.equal((await post("/portal-secret", { task_id: t.id, claim_token: ct }, A.auth)).status, 403, "claimed_at changed");
});

test("claim token: a box aa-control ended no longer holds its tasks; running / stopping / unknown boxes still do", async () => {
  for (const [status, want] of [["running", 409], ["stopping", 409], ["stopped", 200], ["failed", 200], [null, 409]]) {
    const A = await bootstrapped();
    const B = await bootstrapped();
    const { t, ct } = await claimedWithToken(A.row, A.auth);
    if (status) A.row.status = status;
    else A.row.worker_id = "vast-gone";
    Object.assign(t, { claimed_by: `${B.row.worker_id}-1`, claimed_at: new Date().toISOString(), status: "claimed" });
    const r = await post("/claim-token", { task_id: t.id }, B.auth);
    assert.equal(r.status, want, `previous box ${status}`);
    if (want === 200) {
      assert.equal((await post("/portal-secret", { task_id: t.id, claim_token: r.body.claim_token }, B.auth)).status, 200);
      assert.notEqual((await post("/portal-secret", { task_id: t.id, claim_token: ct }, A.auth)).status, 200, "the dead box stays out");
    }
  }
});

test("claim token: only issued fresh (status claimed, recent claimed_at); released tokens stop working and free the task", async () => {
  const A = await bootstrapped();
  const B = await bootstrapped();
  const stale = { id: crypto.randomUUID(), user_id: U1, tenant_host: "x.myworkdayjobs.com", status: "claimed", claimed_by: `${A.row.worker_id}-1`, claimed_at: new Date(Date.now() - 6 * 60000).toISOString(), lease_until: new Date(Date.now() + 600000).toISOString() };
  const running = { ...stale, id: crypto.randomUUID(), status: "running", claimed_at: new Date().toISOString() };
  db.rows("aa_tasks").push(stale, running);
  assert.equal((await post("/claim-token", { task_id: stale.id }, A.auth)).status, 403, "claimed_at too old");
  assert.equal((await post("/claim-token", { task_id: running.id }, A.auth)).status, 403, "not 'claimed'");
  const { t, ct } = await claimedWithToken(A.row, A.auth);
  assert.equal((await post("/claim-release", { task_id: t.id, claim_token: tok() }, A.auth)).status, 403);
  assert.equal((await post("/claim-release", { task_id: t.id, claim_token: ct }, B.auth)).status, 403, "other worker");
  assert.deepEqual((await post("/claim-release", { task_id: t.id, claim_token: ct }, A.auth)).body, { ok: true });
  assert.equal((await post("/portal-secret", { task_id: t.id, claim_token: ct }, A.auth)).status, 403, "released");
  // a later legitimate claim by B (task requeued and claimed again) gets a token
  Object.assign(t, { claimed_by: `${B.row.worker_id}-1`, claimed_at: new Date().toISOString(), status: "claimed" });
  assert.equal((await post("/claim-token", { task_id: t.id }, B.auth)).status, 200);
});

test("legacy rollout flag: AA_BROKER_LEGACY_CLAIMS=1 lets a token-less old worker read /portal-secret; new endpoints still need it", async () => {
  const d = createFakeDb({});
  const app = express();
  app.use("/w", createWorkerBroker({ db: d, env: { ...env, AA_BROKER_LEGACY_CLAIMS: "1" }, vault, log: () => {}, limits: { bootstrapPer10Min: 1000, ipPerMin: 10000, launchPerMin: 10000 } }));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const url = (p) => `http://127.0.0.1:${srv.address().port}/w${p}`;
  const call = async (p, body, h = {}) => { const r = await fetch(url(p), { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) }); return r.status; };
  const { token, row } = launchRow();
  d.rows("aa_worker_launches").push(row);
  const boot = await (await fetch(url("/bootstrap"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ launch_id: row.id, token }) })).json();
  const auth = { authorization: `Bearer ${boot.worker_token}` };
  const t = { id: crypto.randomUUID(), user_id: U1, tenant_host: "acme.myworkdayjobs.com", status: "running", claimed_by: `${row.worker_id}-1`, claimed_at: new Date().toISOString(), lease_until: new Date(Date.now() + 600000).toISOString() };
  d.rows("aa_tasks").push(t);
  assert.equal(await call("/portal-secret", { task_id: t.id }, auth), 200);
  assert.equal(await call("/portal-secret", { task_id: t.id, claim_token: tok() }, auth), 403, "a token that is sent is verified");
  assert.equal(await call("/task-user", { task_id: t.id }, auth), 403);
  assert.equal(await call("/task-answers", { task_id: t.id }, auth), 403);
  srv.close();
});

// ── H2: per-user data through the broker ─────────────────────────────────
test("task-user: profile, answers and needs-you labels of the claimed task's user only", async () => {
  const { row, auth } = await bootstrapped();
  const U2 = "eeeeeeee-0000-4000-8000-000000000002";
  const { t, ct } = await claimedWithToken(row, auth, { user_id: U2 });
  db.rows("aa_profiles").push({ user_id: U2, profile: { name: "Two" }, prefs: {}, resume_path: `${U2}/r.pdf`, email_mode: "inbox", apply_alias: "two", contact_email: null, onboarding_done: true, review_before_apply: false, consent_at: "2026-01-01T00:00:00Z", secret_col: "no" });
  db.rows("aa_answers").push({ user_id: U2, question_key: "facts.notice_days", answer: "30" }, { user_id: U1, question_key: "facts.notice_days", answer: "90" });
  db.rows("aa_needs_you").push(
    { user_id: U2, kind: "question", payload: { question_key: "q.visa", question: "Need a visa? (new)" }, created_at: "2026-12-02T00:00:00Z" },
    { user_id: U2, kind: "question", payload: { question_key: "q.visa", question: "old" }, created_at: "2026-12-01T00:00:00Z" },
    { user_id: U1, kind: "question", payload: { question_key: "q.other", question: "not yours" }, created_at: "2026-12-03T00:00:00Z" },
  );
  const r = await post("/task-user", { task_id: t.id, claim_token: ct }, auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.profile.apply_alias, "two");
  assert.equal(r.body.profile.secret_col, undefined, "only the listed columns");
  assert.deepEqual(r.body.answers, { "facts.notice_days": "30" });
  assert.deepEqual(r.body.labels, { "q.visa": "Need a visa? (new)" });
});

test("task-answers: the claimed task user's recent confident seed rows only, newest per key, seed columns only", async () => {
  const { row, auth } = await bootstrapped();
  const U4 = "eeeeeeee-0000-4000-8000-000000000004";
  const { t, ct } = await claimedWithToken(row, auth, { user_id: U4 });
  const ago = (d) => new Date(Date.now() - d * 24 * 3600_000).toISOString();
  const base = { task_id: t.id, batch_id: null, type: "text", options: [] };
  db.rows("aa_task_answers").push(
    { ...base, id: 1, user_id: U4, question_key: "q.notice", label: "Notice period", answer: "30 days (old)", source: "llm", confidence: 0.9, created_at: ago(5) },
    { ...base, id: 2, user_id: U4, question_key: "q.notice", label: "Notice period", answer: "30 days", source: "llm", confidence: 0.95, created_at: ago(1) },
    { ...base, id: 3, user_id: U4, question_key: "q.visa", label: "Need a visa?", type: "radio", options: ["Yes", "No"], answer: "No", source: "rules", confidence: 1, created_at: ago(2) },
    { ...base, id: 4, user_id: U4, question_key: "q.low", label: "Low", answer: "x", source: "llm", confidence: 0.5, created_at: ago(1) },
    { ...base, id: 5, user_id: U4, question_key: "q.guess", label: "Guess", answer: "x", source: "guess", confidence: 0.99, created_at: ago(1) },
    { ...base, id: 6, user_id: U4, question_key: "q.prof", label: "Profile", answer: "x", source: "profile", confidence: 1, created_at: ago(1) },
    { ...base, id: 7, user_id: U4, question_key: "q.stale", label: "Stale", answer: "x", source: "knowledge", confidence: 0.9, created_at: ago(61) },
    { ...base, id: 8, user_id: U4, question_key: "q.nullconf", label: "No conf", answer: "x", source: "llm", confidence: null, created_at: ago(1) },
    { ...base, id: 9, user_id: U1, question_key: "q.other", label: "Not yours", answer: "secret", source: "llm", confidence: 0.99, created_at: ago(1) },
  );
  const r = await post("/task-answers", { task_id: t.id, claim_token: ct }, auth);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.rows.map((x) => x.question_key).sort(), ["q.notice", "q.visa"]);
  const notice = r.body.rows.find((x) => x.question_key === "q.notice");
  assert.deepEqual(notice, { question_key: "q.notice", label: "Notice period", type: "text", answer: "30 days", source: "llm", confidence: 0.95 });
  assert.equal(r.body.rows.find((x) => x.question_key === "q.visa").options, undefined, "only the seed columns");
  assert.ok(!JSON.stringify(r.body).includes("secret"), "never another user's rows");
  // another worker's claim / a released token gets nothing
  const other = await bootstrapped();
  assert.equal((await post("/task-answers", { task_id: t.id, claim_token: ct }, other.auth)).status, 403);
  assert.deepEqual((await post("/claim-release", { task_id: t.id, claim_token: ct }, auth)).body, { ok: true });
  assert.equal((await post("/task-answers", { task_id: t.id, claim_token: ct }, auth)).status, 403, "released");
});

test("task-answers: at most SEED_MAX keys", async () => {
  const { row, auth } = await bootstrapped();
  const U5 = "eeeeeeee-0000-4000-8000-000000000005";
  const { t, ct } = await claimedWithToken(row, auth, { user_id: U5 });
  const at = new Date(Date.now() - 3600_000).toISOString();
  for (let i = 0; i < 450; i++) db.rows("aa_task_answers").push({ id: 1000 + i, task_id: t.id, user_id: U5, question_key: `q.k${i}`, label: `L${i}`, type: "text", options: [], answer: "a", source: "knowledge", confidence: 0.9, created_at: at });
  const r = await post("/task-answers", { task_id: t.id, claim_token: ct }, auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.rows.length, 400);
});

test("otp / otp-consume: only the task user's authenticated, unconsumed mail; consume is scoped to that user", async () => {
  const { row, auth } = await bootstrapped();
  const U3 = "eeeeeeee-0000-4000-8000-000000000003";
  const { t, ct } = await claimedWithToken(row, auth, { user_id: U3 });
  const recent = new Date(Date.now() - 30000).toISOString();
  db.rows("aa_mail_events").push(
    { id: 101, user_id: U3, sender: "no-reply@acme.com", subject: "Your code", codes: ["123456"], links: [], received_at: recent, consumed_by_task: null, auth_ok: true },
    { id: 102, user_id: U3, sender: "spoof@x.com", subject: "code", codes: ["999999"], received_at: recent, consumed_by_task: null, auth_ok: false },
    { id: 103, user_id: U1, sender: "no-reply@acme.com", subject: "Other user", codes: ["555555"], received_at: recent, consumed_by_task: null, auth_ok: true },
    { id: 104, user_id: U3, sender: "old@acme.com", subject: "old", codes: ["111111"], received_at: new Date(Date.now() - 3600_000).toISOString(), consumed_by_task: null, auth_ok: true },
  );
  const since = new Date(Date.now() - 120000).toISOString();
  const r = await post("/otp", { task_id: t.id, claim_token: ct, since }, auth);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.mails.map((m) => m.id), [101]);
  assert.equal(r.body.mails[0].auth_ok, undefined, "only the listed columns");
  assert.equal((await post("/otp", { task_id: t.id, claim_token: ct, since: "x" }, auth)).status, 400);
  assert.deepEqual((await post("/otp-consume", { task_id: t.id, claim_token: ct, mail_id: 103 }, auth)).body, { consumed: false }, "other user's mail");
  assert.deepEqual((await post("/otp-consume", { task_id: t.id, claim_token: ct, mail_id: 101 }, auth)).body, { consumed: true });
  assert.deepEqual((await post("/otp-consume", { task_id: t.id, claim_token: ct, mail_id: 101 }, auth)).body, { consumed: false }, "once");
  assert.equal(db.rows("aa_mail_events").find((m) => m.id === 101).consumed_by_task, t.id);
  assert.equal(db.rows("aa_mail_events").find((m) => m.id === 103).consumed_by_task, null);
  assert.equal((await post("/otp-consume", { task_id: t.id, claim_token: ct, mail_id: "1; drop" }, auth)).status, 400);
  assert.equal((await post("/otp-consume", { task_id: t.id, mail_id: 104 }, auth)).status, 403, "token required");
});

test("rate limit: bootstrap per IP", async () => {
  const app = express();
  app.use("/w", createWorkerBroker({ db: createFakeDb({}), env, vault, log: () => {}, limits: { bootstrapPer10Min: 2 } }));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const url = `http://127.0.0.1:${srv.address().port}/w/bootstrap`;
  const hit = () => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ launch_id: crypto.randomUUID(), token: tok() }) }).then((r) => r.status);
  assert.deepEqual([await hit(), await hit(), await hit()], [401, 401, 429]);
  srv.close();
});

test("unconfigured broker key -> 503 without leaking", async () => {
  const app = express();
  const d = createFakeDb({});
  const { token, row } = launchRow();
  d.rows("aa_worker_launches").push(row);
  app.use("/w", createWorkerBroker({ db: d, env: {}, vault, log: () => {} }));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const res = await fetch(`http://127.0.0.1:${srv.address().port}/w/bootstrap`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ launch_id: row.id, token }) });
  assert.equal(res.status, 503);
  assert.equal(d.rows("aa_worker_launches")[0].bootstrap_used_at, null, "token not burned");
  srv.close();
});
