import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker, { sign, deliver, forwardMail, RETRY } from '../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const vector = JSON.parse(fs.readFileSync(path.join(here, 'vectors', 'hmac_vector.json'), 'utf8'));
RETRY.baseMs = 1;

test('HMAC vector: WebCrypto sign == node:crypto == stored expected', async () => {
  const web = await sign(vector.secret, vector.ts, vector.body);
  const node = crypto.createHmac('sha256', vector.secret).update(`${vector.ts}.${vector.body}`, 'utf8').digest('hex');
  assert.equal(web, vector.expected_signature);
  assert.equal(node, vector.expected_signature);
  assert.match(web, /^[0-9a-f]{64}$/);
});

function fakeMessage(raw, { to = 'amar.p3x9.globex@apply.vloombox.in', from = 'bounce@myworkday.com', rawSize } = {}) {
  const bytes = new TextEncoder().encode(raw);
  return {
    to, from, rawSize: rawSize ?? bytes.byteLength,
    headers: new Headers(),
    raw: new Blob([bytes]).stream(),
    rejected: null,
    setReject(reason) { this.rejected = reason; },
  };
}

function fakeEnv() {
  const store = new Map();
  return {
    store,
    env: {
      AA_API_BASE: 'https://api.example.test/',
      AA_INBOUND_SECRET: 'test-secret',
      AA_MAIL: { async put(key, value, opts) { store.set(key, { value, opts }); } },
    },
  };
}

test('email(): stores raw in R2, POSTs signed contract body, retries on 503', async (t) => {
  const raw = fs.readFileSync(path.join(here, 'fixtures', 'workday_code.eml'), 'utf8').replace(/\r?\n/g, '\r\n');
  const { env, store } = fakeEnv();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response('{}', { status: calls.length === 1 ? 503 : 200 });
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const pending = [];
  const msg = fakeMessage(raw);
  await worker.email(msg, env, { waitUntil: (p) => pending.push(p) });
  const results = await Promise.all(pending);

  assert.equal(msg.rejected, null);
  assert.equal(store.size, 1);
  const [key, obj] = [...store.entries()][0];
  assert.match(key, /^mail\/\d{4}\/\d{2}\/\d{2}\/[0-9a-f-]{36}\.eml$/);
  assert.equal(obj.opts.httpMetadata.contentType, 'message/rfc822');
  assert.equal(new TextDecoder().decode(obj.value), raw);

  assert.equal(calls.length, 2);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].attempts, 2);
  const { url, init } = calls[1];
  assert.equal(url, 'https://api.example.test/api/inbound/email');
  const ts = init.headers['X-AA-Timestamp'];
  assert.match(ts, /^\d{10}$/);
  const expected = crypto.createHmac('sha256', 'test-secret').update(`${ts}.${init.body}`).digest('hex');
  assert.equal(init.headers['X-AA-Signature'], expected);
  const body = JSON.parse(init.body);
  assert.equal(body.to, 'amar.p3x9.globex@apply.vloombox.in');
  assert.deepEqual(body.codes, ['482913']);
  assert.equal(body.raw_key, key);
  assert.equal(body.is_human, false);
});

test('deliver(): 3 tries max on network errors, no retry on 401', async () => {
  let n = 0;
  const r1 = await deliver({ AA_API_BASE: 'https://x', AA_INBOUND_SECRET: 's' }, { raw_key: null },
    { fetchImpl: async () => { n++; throw new Error('boom'); }, sleep: async () => {} });
  assert.equal(r1.ok, false);
  assert.equal(n, 3);
  n = 0;
  const r2 = await deliver({ AA_API_BASE: 'https://x', AA_INBOUND_SECRET: 's' }, { raw_key: null },
    { fetchImpl: async () => { n++; return new Response('', { status: 401 }); }, sleep: async () => {} });
  assert.equal(r2.ok, false);
  assert.equal(n, 1);
});

test('email(): over 10 MB is rejected, nothing stored or posted', async () => {
  const { env, store } = fakeEnv();
  const pending = [];
  const msg = fakeMessage('Subject: x\r\n\r\nhi', { rawSize: 10 * 1024 * 1024 + 1 });
  await worker.email(msg, env, { waitUntil: (p) => pending.push(p) });
  assert.match(msg.rejected, /too large/);
  assert.equal(store.size, 0);
  assert.equal(pending.length, 0);
});

test('email(): unknown alias is accepted and forwarded (API stores user_id NULL)', async (t) => {
  const { env } = fakeEnv();
  const realFetch = globalThis.fetch;
  let body;
  globalThis.fetch = async (_u, init) => { body = JSON.parse(init.body); return new Response('{}'); };
  t.after(() => { globalThis.fetch = realFetch; });
  const pending = [];
  const msg = fakeMessage('From: a@b.com\r\nSubject: hi\r\n\r\nhello', { to: 'nobody@apply.vloombox.in' });
  await worker.email(msg, env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  assert.equal(msg.rejected, null);
  assert.equal(body.to, 'nobody@apply.vloombox.in');
});

test('email(): R2 failure still delivers with raw_key null', async (t) => {
  const { env } = fakeEnv();
  env.AA_MAIL.put = async () => { throw new Error('r2 down'); };
  const realFetch = globalThis.fetch;
  const realErr = console.error;
  console.error = () => {};
  let body;
  globalThis.fetch = async (_u, init) => { body = JSON.parse(init.body); return new Response('{}'); };
  t.after(() => { globalThis.fetch = realFetch; console.error = realErr; });
  const pending = [];
  await worker.email(fakeMessage('From: a@b.com\r\nSubject: hi\r\n\r\nhello'), env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  assert.equal(body.raw_key, null);
});

test('works with no R2 bucket bound: posts with raw_key null', async () => {
  const { default: worker } = await import('../src/index.js');
  const posted = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { posted.push(JSON.parse(init.body)); return new Response('{"ok":true}', { status: 200 }); };
  try {
    const raw = 'From: Acme Careers <no-reply@myworkday.com>\r\nTo: first.k7q2@apply.vloombox.in\r\nSubject: Your verification code\r\nContent-Type: text/plain\r\n\r\nYour verification code is 482913\r\n';
    const message = {
      from: 'no-reply@myworkday.com', to: 'first.k7q2@apply.vloombox.in', rawSize: raw.length,
      raw: new Response(raw).body, headers: new Headers({ subject: 'Your verification code' }),
      setReject() { throw new Error('should not reject'); },
    };
    const waits = [];
    await worker.email(message, { AA_API_BASE: 'https://api.test', AA_INBOUND_SECRET: 's' }, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].raw_key, null);
    assert.ok(posted[0].codes.includes('482913'));
  } finally { globalThis.fetch = realFetch; }
});

const MAIL = 'From: HR <hr@acme.com>\r\nTo: amar.p3x9@apply.vloombox.in\r\nSubject: Hi\r\nMessage-ID: <1@acme.com>\r\n\r\nHello\r\n';

/** Run email() against an API that gives these answers in turn; returns the forwards the message saw. */
async function forwardsFor(t, answers, { forward, headers } = {}) {
  const realFetch = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => { const a = answers[Math.min(n++, answers.length - 1)]; return new Response(JSON.stringify(a.body || {}), { status: a.status || 200 }); };
  t.after(() => { globalThis.fetch = realFetch; });
  const seen = [];
  const msg = fakeMessage(MAIL);
  if (headers) msg.headers = new Headers(headers);
  msg.forward = forward || (async (to, h) => { seen.push([to, h.get('X-Vloombox-Forwarded')]); });
  await worker.email(msg, fakeEnv().env, { waitUntil: () => {} });
  return seen;
}

test('email(): forwards the original mail where the API says, once', async (t) => {
  assert.deepEqual(await forwardsFor(t, [{ body: { ok: true, forward_to: 'me@gmail.com' } }]), [['me@gmail.com', '1']]);
  assert.deepEqual(await forwardsFor(t, [{ body: { ok: true } }]), []);
});

test('email(): a duplicate is forwarded only when our own retry caused it', async (t) => {
  const dup = { body: { ok: true, duplicate: true, forward_to: 'me@gmail.com' } };
  assert.deepEqual(await forwardsFor(t, [dup]), []);
  assert.deepEqual(await forwardsFor(t, [{ status: 503 }, dup]), [['me@gmail.com', '1']]);
});

test('email(): a failed forward does not fail the mail (the sender would send it again)', async (t) => {
  await forwardsFor(t, [{ body: { ok: true, forward_to: 'me@gmail.com' } }], { forward: async () => { throw new Error('destination address not verified'); } });
});

test('forwardMail(): no loops, no bad addresses', async (t) => {
  assert.deepEqual(await forwardsFor(t, [{ body: { ok: true, forward_to: 'me@gmail.com' } }], { headers: { 'X-Vloombox-Forwarded': '1' } }), []);
  assert.deepEqual(await forwardsFor(t, [{ body: { ok: true, forward_to: 'x.y@apply.vloombox.in' } }]), []);
  const msg = { to: 'a.b@apply.vloombox.in', headers: new Headers(), forward: async () => {} };
  assert.equal(await forwardMail(msg, 'not an address'), false);
  assert.equal(await forwardMail({ ...msg, canBeForwarded: false }, 'me@gmail.com'), false);
  assert.equal(await forwardMail(msg, 'me@gmail.com'), true);
});
