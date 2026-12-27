import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createAuthEmailRouter, safeRedirect } from "../routes/authEmail.js";

function harness({ genErr = null, enabled = true } = {}) {
  const sent = [], calls = [];
  const admin = { auth: { admin: { generateLink: async (o) => { calls.push(o); return genErr ? { data: null, error: genErr } : { data: { properties: { action_link: "https://x.supabase.co/auth/v1/verify?token=t" } }, error: null }; } } } };
  const mail = { isEnabled: () => true, sendEmail: async (m) => { sent.push(m); return { id: "1" }; } };
  const app = express();
  app.use("/api/auth", createAuthEmailRouter({ admin, mail, enabled: () => enabled, limiter: (_q, _s, n) => n(), extraOrigins: [] }));
  return { app, sent, calls };
}
async function post(app, path, body) {
  const srv = app.listen(0); const port = srv.address().port;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/auth/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  } finally { srv.close(); }
}

test("signup creates the user via generateLink and mails the link", async () => {
  const h = harness();
  const r = await post(h.app, "signup", { email: "A@b.com", password: "longenough", full_name: "Ann", redirectTo: "https://evil.com/auth" });
  assert.equal(r.status, 200);
  assert.equal(h.calls[0].type, "signup");
  assert.equal(h.calls[0].email, "a@b.com");
  assert.equal(h.calls[0].options.redirectTo, "https://www.vloombox.in/auth");
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].html, /verify\?token=t/);
});

test("signup: existing email is a 409, short password a 400, disabled a fallback", async () => {
  assert.equal((await post(harness({ genErr: { code: "email_exists", message: "already registered" } }).app, "signup", { email: "a@b.com", password: "longenough" })).status, 409);
  assert.equal((await post(harness().app, "signup", { email: "a@b.com", password: "short" })).status, 400);
  const off = await post(harness({ enabled: false }).app, "signup", { email: "a@b.com", password: "longenough" });
  assert.equal(off.status, 503); assert.equal(off.body.fallback, true);
});

test("resend never reveals whether the account exists", async () => {
  const h = harness({ genErr: { status: 404, message: "User not found" } });
  const r = await post(h.app, "resend-confirmation", { email: "nobody@b.com" });
  assert.equal(r.status, 200); assert.equal(h.sent.length, 0);
});

test("resend for an unknown address never asks for a magic link, which would create the account", async () => {
  const calls = [], sent = [];
  let exists = false;
  const admin = { auth: { admin: { generateLink: async (o) => {
    calls.push(o.type);
    if (!exists && o.type === "recovery") return { data: null, error: { status: 404, code: "user_not_found" } };
    return { data: { properties: { action_link: `https://x/verify?type=${o.type}` } }, error: null };
  } } } };
  const app = express();
  app.use("/api/auth", createAuthEmailRouter({ admin, mail: { isEnabled: () => true, sendEmail: async (m) => { sent.push(m); return { id: "1" }; } }, enabled: () => true, limiter: (_q, _s, n) => n(), extraOrigins: [] }));
  const settle = () => new Promise((r) => setTimeout(r, 20)); // the work runs after the answer
  const a = await post(app, "resend-confirmation", { email: "nobody@b.com" }); await settle();
  assert.deepEqual(calls, ["recovery"]); assert.equal(sent.length, 0);
  exists = true;
  const b = await post(app, "resend-confirmation", { email: "ann@b.com" }); await settle();
  assert.deepEqual(calls, ["recovery", "recovery", "magiclink"]);
  assert.equal(sent.length, 1); assert.match(sent[0].html, /type=magiclink/);
  assert.deepEqual(a, b);
});

test("safeRedirect only allows our /auth page", () => {
  assert.equal(safeRedirect("http://localhost:5173/auth"), "http://localhost:5173/auth");
  assert.equal(safeRedirect("https://www.vloombox.in/evil"), "https://www.vloombox.in/auth");
  assert.equal(safeRedirect("javascript:alert(1)"), "https://www.vloombox.in/auth");
});
