// An auth outage must not look like an invalid session: 503 from the server, no sign-out in the browser.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { requireAuth, verifyToken } from "../lib/requireAuth.js";
import { badUpload, errorResponse } from "../lib/httpError.js";
import { buildFilename } from "../lib/filename.js";
import { sendMany } from "../services/resend.js";

const client = (result) => ({ auth: { getUser: async () => { if (result instanceof Error) throw result; return result; } } });

test("verifyToken: outage is 'unavailable', a rejected token is not", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const e of [{ name: "AuthRetryableFetchError", status: 0 }, { status: 503 }, { status: 500 }, { status: 429 }]) {
    assert.deepEqual(await verifyToken("t1", client({ data: { user: null }, error: e })), { user: null, unavailable: true });
  }
  assert.equal((await verifyToken("t1", client(new TypeError("fetch failed")))).unavailable, true);
  for (const status of [400, 401, 403]) {
    assert.deepEqual(await verifyToken("t1", client({ data: { user: null }, error: { status } })), { user: null, unavailable: false });
  }
  assert.equal((await verifyToken("t2", client({ data: { user: { id: "u1", email: "a@b.com" } }, error: null }))).user.id, "u1");
});

test("requireAuth: 503 when the token cannot be checked, 401 without one", async (t) => {
  t.mock.method(console, "error", () => {});
  const { supabaseAdmin } = await import("../lib/supabaseAdmin.js");
  let configured = true;
  try { void supabaseAdmin.auth; } catch { configured = false; }
  const call = async (headers) => {
    const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await requireAuth({ headers }, res, () => { res.code = 200; });
    return res;
  };
  assert.equal((await call({})).code, 401);
  if (configured) return t.skip("a real Supabase client is configured here; not calling it");
  const r = await call({ authorization: "Bearer whatever" });
  assert.equal(r.code, 503);
  assert.equal(r.body.error, "auth_unavailable");
});

let n = 0;
/** src/lib/apiClient.js with a fake supabase; `statuses` = what the API answers, in order. */
async function browser({ statuses, refresh, error = "x" }) {
  const calls = { signOut: 0, tokens: [] };
  const key = `__sb${n++}`;
  globalThis[key] = { auth: {
    getSession: async () => ({ data: { session: { access_token: "old" } } }),
    refreshSession: refresh,
    signOut: async () => { calls.signOut += 1; },
  } };
  const src = readFileSync(new URL("../src/lib/apiClient.js", import.meta.url), "utf8");
  const patched = src.replace("import { supabase } from './supabase'", `const supabase = globalThis.${key}`);
  assert.notEqual(patched, src);
  const { apiFetch } = await import(`data:text/javascript,${encodeURIComponent(patched)}`);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, o) => { calls.tokens.push(o.headers.Authorization); const s = statuses.shift(); return new Response(JSON.stringify(s === 200 ? { ok: true } : { error }), { status: s }); };
  try { calls.result = await apiFetch("/api/x"); } catch (e) { calls.error = e; } finally { globalThis.fetch = realFetch; }
  return calls;
}
const failed = (error) => async () => ({ data: { session: null }, error });

test("browser: a 503 never refreshes or signs out", async () => {
  const c = await browser({ statuses: [503], refresh: () => assert.fail("no refresh on 503") });
  assert.equal(c.error.status, 503); assert.equal(c.signOut, 0);
});
test("browser: a refresh that could not be done keeps the session", async () => {
  for (const refresh of [failed({ name: "AuthRetryableFetchError", status: 0 }), failed({ status: 502 }), failed({ status: 429 }), async () => { throw new TypeError("Failed to fetch"); }]) {
    const c = await browser({ statuses: [401], refresh });
    assert.equal(c.error.status, 401); assert.equal(c.signOut, 0);
  }
});
test("browser: a new token that meets an outage keeps the session", async () => {
  const c = await browser({ statuses: [401, 503], refresh: async () => ({ data: { session: { access_token: "new" } }, error: null }) });
  assert.equal(c.error.status, 503); assert.equal(c.signOut, 0);
});
test("browser: a dead session is still signed out, a good refresh still retries", async () => {
  assert.equal((await browser({ statuses: [401], refresh: failed({ status: 400, code: "refresh_token_not_found" }) })).signOut, 1);
  assert.equal((await browser({ statuses: [401, 401], refresh: async () => ({ data: { session: { access_token: "new" } }, error: null }) })).signOut, 1);
  const ok = await browser({ statuses: [401, 200], refresh: async () => ({ data: { session: { access_token: "new" } }, error: null }) });
  assert.deepEqual(ok.result, { ok: true }); assert.equal(ok.signOut, 0);
  assert.deepEqual(ok.tokens, ["Bearer old", "Bearer new"]);
});

test("browser: being asked to sign in again for a saved password is not a dead session", async () => {
  const c = await browser({ statuses: [401], refresh: () => assert.fail("no refresh"), error: { code: "reauth_required", message: "Confirm it's you." } });
  assert.equal(c.error.code, "reauth_required"); assert.equal(c.signOut, 0); assert.deepEqual(c.tokens, ["Bearer old"]);
});

test("sendMany sends one at a time and retries a 429", async () => {
  let busy = 0, max = 0; const waits = []; const tries = {};
  const send = async (m) => {
    busy += 1; max = Math.max(max, busy); await Promise.resolve(); busy -= 1;
    tries[m.to] = (tries[m.to] || 0) + 1;
    if (m.to === "b" && tries.b < 3) return { error: true, status: 429 };
    if (m.to === "c") return { error: true, status: 422 };
    if (m.to === "d") return { error: true, status: 429 };
    return { id: "1" };
  };
  const r = await sendMany(["a", "b", "c", "d"].map((to) => ({ to })), { send, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(r, { sent: 2, skipped: 0, failed: 2 });
  assert.equal(max, 1);
  assert.deepEqual(tries, { a: 1, b: 3, c: 1, d: 4 });
  assert.ok(waits.length >= 8);
});

test("a wrong file type and an oversized body are client errors, the rest stays opaque", () => {
  assert.deepEqual(errorResponse(badUpload("Only PDF files are allowed.")), { status: 400, body: { error: "Only PDF files are allowed." } });
  assert.equal(errorResponse(Object.assign(new Error("request entity too large"), { status: 413 })).status, 413);
  assert.equal(errorResponse(Object.assign(new Error("File too large"), { name: "MulterError" })).status, 400);
  assert.deepEqual(errorResponse(new Error("secret detail")), { status: 500, body: { error: "Something went wrong." } });
});

test("a name without Latin letters still gives a proper file name", () => {
  assert.equal(buildFilename({ fullName: "\u0905\u092e\u0930" }), "Candidate_Resume.pdf");
  assert.equal(buildFilename({ fullName: "Ann Lee", company: "Acme" }), "Ann_Lee_Resume_Acme.pdf");
});
