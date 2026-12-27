/** Company mail forwarded to the user's own email: lib/autoapply/emailForward.js, its two routes, the inbound answer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { cloudflareAddresses, forwardState } from "../lib/autoapply/emailForward.js";
import { signInbound } from "../lib/autoapply/inbound.js";
import { createAutoApplyRouter, createInboundHandler } from "../routes/autoapply.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const U = "aaaaaaaa-0000-4000-8000-000000000001";
const LOGIN = "login@example.com";
const ENV = { CF_ACCOUNT_ID: "acc", CF_EMAIL_ROUTING_TOKEN: "tok" };

/** Cloudflare's destination address API in memory: create fails for an address it has; the list filters on verified. */
function fakeCloudflare() {
  const rows = [];
  const log = [];
  let id = 0;
  const reply = (status, result, errors = []) => new Response(JSON.stringify({ success: status < 400, result, errors }), { status });
  const fetchImpl = async (url, { method, headers, body }) => {
    assert.equal(headers.Authorization, "Bearer tok");
    const u = new URL(url);
    const one = u.pathname.split("/addresses/")[1];
    log.push(`${method}${one ? " id" : ""}`);
    assert.ok(u.pathname.startsWith("/client/v4/accounts/acc/email/routing/addresses"));
    if (method === "POST") {
      const { email } = JSON.parse(body);
      if (rows.some((r) => r.email === email)) return reply(400, null, [{ code: 2000, message: "exists" }]);
      const r = { id: `cf${++id}`, email, verified: null };
      rows.push(r);
      return reply(200, r);
    }
    if (one) {
      const i = rows.findIndex((r) => r.id === one);
      if (i < 0) return reply(404, null, [{ code: 2015, message: "Address not found" }]);
      if (method === "DELETE") return reply(200, rows.splice(i, 1)[0]);
      return reply(200, rows[i]);
    }
    return reply(200, rows.filter((r) => String(!!r.verified) === (u.searchParams.get("verified") ?? "true")));
  };
  return { rows, log, api: cloudflareAddresses(ENV, fetchImpl) };
}

async function setup(t, { profile = {}, cloudflare } = {}) {
  const clock = { t: Date.parse("2026-12-28T10:00:00Z") };
  const db = createFakeDb({ aa_profiles: [{ user_id: U, apply_alias: "amar.p3x9", contact_email: "Me@Gmail.com", onboarding_done: true, ...profile }] });
  const mailDb = createFakeDb();
  const cf = fakeCloudflare();
  const app = express();
  app.post("/inbound", express.raw({ type: () => true }), createInboundHandler({ db, mailDb, env: ENV, getSecret: () => "s", sendPush: async () => ({ sent: 0 }), resend: { sendEmail: async () => ({ id: "x" }) } }));
  app.use(express.json());
  app.use("/aa", createAutoApplyRouter({
    db, mailDb, env: {}, getUserPlan: async () => "pro", cloudflare: cloudflare === undefined ? cf.api : cloudflare,
    limiters: { forward: (_q, _s, next) => next() }, now: () => new Date(clock.t),
    authenticate: (req, _res, next) => { req.user = { id: U, email: LOGIN }; next(); },
  }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const r = await fetch(`${base}/aa${path}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const inbound = async (over = {}) => {
    const raw = JSON.stringify({ to: "amar.p3x9.acme@apply.vloombox.in", from: "hr@acme.com", subject: "About your application", text_excerpt: "Hello Amar", codes: [], links: [], message_id: `<${Math.random()}@acme.com>`, received_at: new Date().toISOString(), auth: { dmarc: "pass" }, ...over });
    const ts = String(Math.floor(Date.now() / 1000));
    const r = await fetch(`${base}/inbound`, { method: "POST", headers: { "X-AA-Timestamp": ts, "X-AA-Signature": signInbound("s", ts, raw) }, body: raw });
    return r.json();
  };
  return { db, cf, call, inbound, clock, prof: () => db.rows("aa_profiles")[0] };
}

test("ask, tap the link, mail is forwarded", async (t) => {
  const { cf, call, inbound, prof } = await setup(t);
  assert.deepEqual((await call("GET", "/email-forward")).json.forward, { status: "none", address: "me@gmail.com" });
  const r = await call("POST", "/email-forward");
  assert.equal(r.status, 200);
  assert.equal(r.json.forward.status, "pending");
  assert.equal((await inbound()).forward_to, undefined, "nothing before the link is tapped");
  assert.equal((await call("GET", "/email-forward")).json.forward.status, "pending");
  cf.rows[0].verified = "2026-12-28T10:01:00Z";
  assert.equal((await call("GET", "/email-forward")).json.forward.status, "verified");
  assert.ok(prof().forward_verified_at);
  assert.equal((await call("GET", "/me")).json.email.forward.status, "verified");
  assert.equal((await inbound()).forward_to, "me@gmail.com");
});

test("codes, unauthenticated mail and unknown aliases are not forwarded", async (t) => {
  const { inbound } = await setup(t, { profile: { forward_email: "me@gmail.com", forward_cf_id: "x", forward_verified_at: "2026-12-28T10:00:00Z" } });
  assert.equal((await inbound()).forward_to, "me@gmail.com");
  assert.equal((await inbound({ subject: "Your verification code", text_excerpt: "Your verification code is 482913", codes: ["482913"] })).forward_to, undefined);
  assert.equal((await inbound({ auth: { dmarc: "fail" } })).forward_to, undefined);
  assert.equal((await inbound({ to: "someone.zzzz@apply.vloombox.in" })).forward_to, undefined);
  const again = { message_id: "<same@acme.com>" };
  await inbound(again);
  assert.deepEqual(await inbound(again), { ok: true, duplicate: true, forward_to: "me@gmail.com" });
});

test("sending the link again waits two minutes, then replaces the unverified address", async (t) => {
  const { cf, call, clock } = await setup(t);
  await call("POST", "/email-forward");
  assert.equal((await call("POST", "/email-forward")).status, 429);
  clock.t += 121_000;
  assert.equal((await call("POST", "/email-forward")).json.forward.status, "pending");
  assert.deepEqual(cf.rows.map((r) => r.id), ["cf2"]);
});

test("a changed address stops forwarding until the new one is confirmed; a verified one is never deleted", async (t) => {
  const { cf, call, inbound } = await setup(t);
  await call("POST", "/email-forward");
  cf.rows[0].verified = "x";
  await call("GET", "/email-forward");
  await call("PUT", "/profile", { contact_email: "new@gmail.com" });
  assert.equal((await inbound()).forward_to, undefined);
  assert.equal((await call("GET", "/me")).json.email.forward.status, "none");
  assert.equal((await call("POST", "/email-forward")).json.forward.address, "new@gmail.com");
  assert.deepEqual(cf.rows.map((r) => r.email), ["me@gmail.com", "new@gmail.com"]);
});

test("an address someone verified before: only the sign-in email is accepted", async (t) => {
  const { cf, call } = await setup(t);
  cf.rows.push({ id: "old1", email: "me@gmail.com", verified: "x" }, { id: "old2", email: LOGIN, verified: "x" });
  const r = await call("POST", "/email-forward");
  assert.deepEqual([r.status, r.json.error.code], [409, "address_in_use"]);
  await call("PUT", "/profile", { contact_email: "" });
  assert.equal((await call("POST", "/email-forward")).json.forward.status, "verified");
  assert.equal(cf.rows.length, 2);
});

test("the contact email is never empty and never our own domain", async (t) => {
  const { call, prof } = await setup(t);
  await call("PUT", "/profile", { contact_email: null });
  assert.equal(prof().contact_email, LOGIN);
  assert.equal((await call("PUT", "/profile", { contact_email: "a.b@apply.vloombox.in" })).status, 400);
});

test("off without the env, and before the migration", async (t) => {
  assert.equal(cloudflareAddresses({}), null);
  assert.equal(forwardState({ contact_email: "a@b.c" }, { enabled: true }).status, "off");
  const { call } = await setup(t, { cloudflare: null });
  assert.equal((await call("GET", "/email-forward")).json.forward.status, "off");
  assert.equal((await call("POST", "/email-forward")).status, 503);
});

test("Cloudflare down: a clear error, and the status page still answers", async (t) => {
  const down = cloudflareAddresses(ENV, async () => new Response("no", { status: 500 }));
  const { call } = await setup(t, { cloudflare: { ...down, find: async () => null } });
  assert.deepEqual([(await call("POST", "/email-forward")).status], [502]);
  assert.equal((await call("GET", "/email-forward")).status, 200);
});
