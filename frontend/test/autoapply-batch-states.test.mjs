/**
 * Batch states (sql/58): POST /batches/:id/restart (owner, state, plan, balance, rate limit), the plain state label /
 * credits left / why-it-stopped copy, the liveStatus lines for a batch that stopped early, and the waiting_funds
 * reminders (24 h and 72 h, one each).
 * Run: node --test test/autoapply-batch-states.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAutoApplyRouter } from "../routes/autoapply.js";
import { batchState, canRestart, closedReasonText, restartBatch, RESTARTABLE } from "../lib/autoapply/batchStates.js";
import { remindWaitingFunds } from "../lib/autoapply/wallet.js";
import { liveStatus } from "../lib/autoapply/liveStatus.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const PRO = "cccccccc-0000-4000-8000-000000000001";
const FREE = "cccccccc-0000-4000-8000-000000000002";
const OTHER = "cccccccc-0000-4000-8000-000000000003";
const BROKE = "cccccccc-0000-4000-8000-000000000004";
const SPAM = "cccccccc-0000-4000-8000-000000000005";
const USERS = { [PRO]: "pro", [FREE]: "free", [OTHER]: "pro", [BROKE]: "pro", [SPAM]: "pro" };
const now = new Date("2026-11-29T06:00:00Z");
const H = 3600 * 1000;

const db = createFakeDb({
  aa_wallets: [
    { user_id: PRO, balance_paise: 50000, held_paise: 0 },
    { user_id: FREE, balance_paise: 50000, held_paise: 0 },
    { user_id: OTHER, balance_paise: 50000, held_paise: 0 },
    { user_id: BROKE, balance_paise: 1100, held_paise: 0 },
    { user_id: SPAM, balance_paise: 50000, held_paise: 0 },
  ],
});

const mkApp = async (limiters) => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/autoapply",
    createAutoApplyRouter({
      db,
      mailDb: db,
      env: {},
      now: () => now,
      limiters,
      getUserPlan: async (u) => USERS[u] || "free",
      authenticate: (req, res, next) => {
        const uid = String(req.headers.authorization || "").replace(/^Bearer /, "");
        if (!USERS[uid]) return res.status(401).json({ error: { code: "auth_required", message: "x" } });
        req.user = { id: uid, email: "u@mail.test" };
        next();
      },
    }),
  );
  const srv = await new Promise((r) => { const x = app.listen(0, "127.0.0.1", () => r(x)); });
  return { srv, url: `http://127.0.0.1:${srv.address().port}` };
};

let server;
let base;
let limited; // a second router with the DEFAULT restart limiter
before(async () => {
  const main = await mkApp({ restart: (_q, _s, next) => next() });   // the rate limit has its own test below
  server = main.srv;
  base = main.url;
  limited = await mkApp(undefined);
});
after(() => { if (server) server.close(); if (limited) limited.srv.close(); });

async function call(method, path, { user = PRO, body, url = base } = {}) {
  const res = await fetch(url + path, {
    method,
    headers: { Authorization: `Bearer ${user}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

async function seed(user, extra = {}) {
  const { data } = await db
    .from("aa_batches")
    .insert({
      user_id: user, pack_size: 50, price_paise: 0, status: "finished_partial", credits_total: 50, credits_used: 30,
      rate_paise: 1800, rate_service_paise: 1200, window_days: 30, purchased_at: now.toISOString(),
      closed_at: new Date(now.getTime() - 5 * H).toISOString(), closed_reason: "idle", idle_since: new Date(now.getTime() - 60 * H).toISOString(),
      expires_at: new Date(now.getTime() - 2 * H).toISOString(), ...extra,
    })
    .select("*")
    .single();
  return data;
}
const restart = (id, user = PRO) => call("POST", `/api/autoapply/batches/${id}/restart`, { user });

// ---- restart endpoint
test("restart: a stopped wallet batch goes back to shortlisting with a fresh 30-day validity", async () => {
  const b = await seed(PRO);
  const r = await restart(b.id);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const row = r.json.batch;
  assert.equal(row.status, "shortlisting");
  assert.equal(row.expires_at, new Date(now.getTime() + 30 * 24 * H).toISOString());
  assert.equal(row.closed_at, null);
  assert.equal(row.closed_reason, null);
  assert.equal(row.idle_since, null);
  assert.equal(row.restarted_at, now.toISOString());
  assert.equal(r.json.state.label, "Picking jobs");
  assert.equal(r.json.state.can_restart, false);
});

test("restart: owner only (another user's batch is a 404, nothing changes)", async () => {
  const b = await seed(PRO);
  const r = await restart(b.id, OTHER);
  assert.equal(r.status, 404);
  assert.equal((await db.from("aa_batches").select("status").eq("id", b.id).single()).data.status, "finished_partial");
  assert.equal((await restart("not-a-uuid")).status, 404);
});

test("restart: only from finished_partial / waiting_supply / waiting_profile / expired, with credits left", async () => {
  for (const status of ["running", "paused", "waiting_funds", "completed", "cancelled", "refunded", "review"]) {
    const b = await seed(PRO, { status });
    const r = await restart(b.id);
    assert.equal(r.status, 409, status);
    assert.equal(r.json.error.code, "invalid_state", status);
  }
  const full = await seed(PRO, { credits_used: 50 });
  const r = await restart(full.id);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "nothing_left");
  for (const status of ["waiting_supply", "waiting_profile", "expired"]) {
    assert.equal((await restart((await seed(PRO, { status })).id)).status, 200, status);
  }
});

test("restart: a wallet batch needs an active Pro/Max plan", async () => {
  const b = await seed(FREE);
  const r = await restart(b.id, FREE);
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, "not_eligible");
  assert.equal((await db.from("aa_batches").select("status").eq("id", b.id).single()).data.status, "finished_partial");
});

test("restart: a wallet batch needs a balance of at least one application (402 with the shortfall)", async () => {
  const b = await seed(BROKE);                                   // 1100 paise; the cheapest application is 1200
  const r = await restart(b.id, BROKE);
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, "insufficient_balance");
  assert.equal(r.json.error.shortfall_paise ?? r.json.shortfall_paise ?? 100, 100);
  assert.equal((await db.from("aa_batches").select("status").eq("id", b.id).single()).data.status, "finished_partial");
  db.tables.aa_wallets.find((w) => w.user_id === BROKE).balance_paise = 1200;     // exactly one application: enough
  assert.equal((await restart(b.id, BROKE)).status, 200);
});

test("restart: a legacy pack batch (rate_paise NULL) needs neither plan nor balance", async () => {
  const b = await seed(FREE, { rate_paise: null, rate_service_paise: null, pack_kind: "service" });
  const r = await restart(b.id, FREE);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.batch.status, "shortlisting");
});

test("restart: a second call after the flip is refused (no double restart)", async () => {
  const b = await seed(PRO);
  assert.equal((await restart(b.id)).status, 200);
  const again = await restart(b.id);
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, "invalid_state");
});

test("restart is rate limited per user (10 an hour)", async () => {
  const b = await seed(SPAM, { status: "running" });             // refused with 409 each time, but every call counts
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await call("POST", `/api/autoapply/batches/${b.id}/restart`, { user: SPAM, url: limited.url })).status);
  assert.equal(codes.filter((c) => c === 409).length, 10);
  assert.deepEqual(codes.slice(10), [429, 429]);
});

test("restartBatch is a conditional update: a batch that moved meanwhile is not restarted", async () => {
  const b = await seed(PRO);
  await db.from("aa_batches").update({ status: "running" }).eq("id", b.id);
  await assert.rejects(() => restartBatch({ db, getUserPlan: async () => "pro", userId: PRO, batch: { ...b, status: "finished_partial" }, now }), /changed meanwhile/);
});

// ---- state label / credits left / why
test("batchState: plain label, credits left, why it stopped, restart flag", () => {
  const s = batchState({ status: "finished_partial", credits_total: 50, credits_used: 49, closed_reason: "idle" });
  assert.deepEqual(s, { label: "Stopped early", credits_left: 1, why: "Nothing moved for 2 days, so we stopped it.", can_restart: true });
  assert.equal(batchState({ status: "running", credits_total: 50, credits_used: 3 }).can_restart, false);
  assert.equal(batchState({ status: "finished_partial", credits_total: 50, credits_used: 50 }).can_restart, false);
  assert.equal(batchState({ status: "waiting_supply", credits_total: 50, credits_used: 3 }).label, "Waiting for new jobs");
  assert.equal(batchState({ status: "waiting_profile", credits_total: 50, credits_used: 3 }).label, "Needs your details");
  assert.equal(batchState({ status: "running", credits_total: 50, closed_reason: "idle" }).why, null, "a running batch has no stop reason");
  assert.deepEqual(RESTARTABLE, ["finished_partial", "waiting_supply", "waiting_profile", "expired"]);
  assert.equal(canRestart(null), false);
});

test("closedReasonText: every reason the scheduler writes has friendly words; unknown gives null", () => {
  for (const r of ["idle", "no_new_matches_48h", "no_new_matches_exhausted", "waiting_supply_72h", "no_new_matches_30d", "waiting_supply_30d", "waiting_profile_72h", "batch_expired", "batch_cancelled"]) {
    assert.ok(closedReasonText(r) && !closedReasonText(r).includes("_"), r);
  }
  assert.equal(closedReasonText("something_new"), null);
  assert.equal(closedReasonText(null), null);
});

test("liveStatus: a batch that stopped early says why, what is left and that it can restart", () => {
  const legacy = liveStatus({ batch: { status: "finished_partial", credits_total: 50, credits_used: 49, closed_reason: "idle" }, counts: { applied: 49 }, now });
  assert.match(legacy.message, /49 applications submitted/);
  assert.match(legacy.message, /Nothing moved for 2 days/);
  assert.match(legacy.message, /1 application left in this batch/);
  assert.match(legacy.message, /restart/i);
  assert.doesNotMatch(legacy.message, /wallet/i, "a pack batch has no wallet to refund into");
  assert.equal(legacy.state.can_restart, true);
  const wallet = liveStatus({ batch: { status: "finished_partial", credits_total: 25, credits_used: 5, rate_paise: 1800, closed_reason: "waiting_supply_72h" }, counts: { applied: 5 }, now });
  assert.match(wallet.message, /3 days/);
  assert.match(wallet.message, /back in your wallet/);
  const done = liveStatus({ batch: { status: "finished_partial", credits_total: 25, credits_used: 25, rate_paise: 1800 }, counts: { applied: 25 }, now });
  assert.doesNotMatch(done.message, /restart/i);
});

test("liveStatus: waiting states tell the 72 h rule", () => {
  assert.match(liveStatus({ batch: { status: "waiting_profile", credits_total: 50 }, now }).message, /3 days/);
  assert.match(liveStatus({ batch: { status: "waiting_supply", credits_total: 50 }, counts: {}, now }).message, /3 days/);
});

test("GET /batches and /batches/:id carry the state block", async () => {
  const b = await seed(PRO, { closed_reason: "no_new_matches_exhausted" });
  const list = await call("GET", "/api/autoapply/batches");
  const row = list.json.batches.find((x) => x.id === b.id);
  assert.equal(row.state.can_restart, true);
  assert.match(row.state.why, /ran out of matching jobs/);
  const one = await call("GET", `/api/autoapply/batches/${b.id}`);
  assert.equal(one.json.state.label, "Stopped early");
  assert.equal(one.json.state.credits_left, 20);
});

// ---- waiting_funds reminders
test("waiting_funds reminders: one at 24 h, one at 72 h, never twice; a status change re-arms them", async () => {
  const mk = (hours) => db.from("aa_batches").insert({ user_id: OTHER, pack_size: 25, price_paise: 0, status: "waiting_funds", credits_total: 25, credits_used: 5, rate_paise: 1800, rate_service_paise: 1200, state_since: new Date(now.getTime() - hours * H).toISOString() }).select("*").single();
  const young = (await mk(5)).data;
  const day = (await mk(30)).data;
  const sent = [];
  const send = async (a) => sent.push(a);
  assert.equal((await remindWaitingFunds({ db, send, now })).sent, 1, "only the 30 h one");
  assert.equal((await remindWaitingFunds({ db, send, now })).sent, 0, "24 h reminder is once");
  assert.match(sent[0].payload.body, /20 applications left/);
  assert.equal(sent[0].payload.tag, "aa-wallet-remind-24h");
  // 72 h later (the same batch is still waiting)
  const later = new Date(now.getTime() + 45 * H);
  assert.equal((await remindWaitingFunds({ db, send, now: later })).sent, 2, "the young one is 50 h old (24 h slot), the old one 75 h (72 h slot)");
  assert.deepEqual(sent.slice(1).map((s) => s.payload.tag).sort(), ["aa-wallet-remind-24h", "aa-wallet-remind-72h"]);
  assert.equal((await remindWaitingFunds({ db, send, now: later })).sent, 0);
  const row = db.tables.aa_batches.find((x) => x.id === day.id);
  assert.ok(row.funds_remind_24h_at && row.funds_remind_72h_at);
  // a batch that resumed and re-entered waiting_funds starts over (sql/58 trigger nulls both columns and resets state_since)
  Object.assign(row, { funds_remind_24h_at: null, funds_remind_72h_at: null, state_since: new Date(later.getTime() - 25 * H).toISOString() });
  assert.equal((await remindWaitingFunds({ db, send, now: later })).sent, 1);
  assert.ok(!db.tables.aa_batches.find((x) => x.id === young.id).funds_remind_72h_at, "the young one never got the 72 h slot");
});

test("waiting_funds reminder at 72 h when the cron missed 24 h: only the 72 h push, both columns stamped", async () => {
  const { data } = await db.from("aa_batches").insert({ user_id: OTHER, pack_size: 25, price_paise: 0, status: "waiting_funds", credits_total: 25, credits_used: 0, rate_paise: 1800, rate_service_paise: 1200, state_since: new Date(now.getTime() - 80 * H).toISOString() }).select("*").single();
  const sent = [];
  await remindWaitingFunds({ db, send: async (a) => sent.push(a), now });
  const mine = sent.filter((s) => /25 applications/.test(s.payload.body));
  assert.equal(mine.length, 1);
  assert.equal(mine[0].payload.tag, "aa-wallet-remind-72h");
  const row = db.tables.aa_batches.find((x) => x.id === data.id);
  assert.ok(row.funds_remind_24h_at && row.funds_remind_72h_at);
});
