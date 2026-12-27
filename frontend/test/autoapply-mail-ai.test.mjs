import test from "node:test";
import assert from "node:assert/strict";
import { actionLinks, buildPrompt, checkVerdict, mailReader, needsAiLook, readMail } from "../lib/autoapply/mailAi.js";
import { classifyMail } from "../lib/autoapply/classify.js";
import { settleMail, settlePendingMail, storeInbound } from "../lib/autoapply/inbound.js";
import { sendInstantEmail, sendDailyAlerts } from "../lib/autoapply/mailJobs.js";
import { announceMail, runMailReader, runNeedsYouJobs, runWalletFundsNotices } from "../routes/autoapply.js";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const U = "aaaaaaaa-0000-4000-8000-000000000001";
const look = (m) => needsAiLook(m, classifyMail(m));
const TEST_MAIL = { sender: "no-reply@acme.com", subject: "Next step", text_excerpt: "Please complete the coding test within 5 days: https://assess.acme.com/t/987" };
const verdict = (label, quote, link = 0, sure = true) => async () => ({ label, sure, quote, link });
const quiet = { push: null };

function world(extra = {}) {
  const db = createFakeDb({ aa_profiles: [{ user_id: U, apply_alias: "deb.k7q2", contact_email: "me@example.com", alert_prefs: {}, ...extra }] });
  const mailDb = createFakeDb({ aa_mail_events: [], aa_interviews: [] });
  const mails = [];
  const resend = { async sendEmail(m) { mails.push(m); return { id: "re_1" }; } };
  const pushes = [];
  const sendPush = async (a) => { pushes.push(a); return { sent: 1 }; };
  return { db, mailDb, mails, pushes, deps: { resend, sendPush, getAuthEmail: async () => null, baseUrl: "https://x.test" } };
}
const payload = (over) => ({ to: "deb.k7q2@apply.vloombox.in", from: "no-reply@acme.com", from_name: "Acme", subject: "Next step", received_at: new Date().toISOString(), codes: [], links: [], is_human: false, message_id: `<${Math.random()}@x>`, auth: { dmarc: "pass" }, text_excerpt: "", ...over });

test("only a mail the user could act on is read", () => {
  assert.equal(look(TEST_MAIL), true);
  assert.equal(look({ sender: "jane@acme.com", subject: "Hello", text_excerpt: "Are you free tomorrow?", is_human: true }), true);
  assert.equal(look({ sender: "talent@acme.com", subject: "Your application", text_excerpt: "Could you share your notice period?" }), true);
  assert.equal(look({ sender: "no-reply@acme.com", subject: "Interview", text_excerpt: "We received your application. If shortlisted we will schedule an interview." }), false);
  assert.equal(look({ sender: "no-reply@acme.com", subject: "Update", text_excerpt: "Unfortunately we will not be moving forward. https://acme.com/jobs/1" }), false);
  assert.equal(look({ sender: "no-reply@acme.com", subject: "Your code", text_excerpt: "Your verification code is 482913", codes: ["482913"] }), false);
});

test("footer, social, image and home page links are not something to act on", () => {
  assert.deepEqual(actionLinks({ text: "https://acme.com https://acme.com/unsubscribe?u=1 https://www.linkedin.com/company/acme https://cdn.acme.com/logo.png https://acme.com/form/77." }), ["https://acme.com/form/77"]);
});

test("a label needs a sure verdict and a sentence that is really in the mail", () => {
  const q = "Please complete the coding test within 5 days";
  assert.deepEqual(checkVerdict({ label: "test", sure: true, quote: q, link: 1 }, TEST_MAIL), { kind: "assessment", url: "https://assess.acme.com/t/987" });
  assert.equal(checkVerdict({ label: "test", sure: false, quote: q, link: 1 }, TEST_MAIL).kind, null);
  assert.equal(checkVerdict({ label: "interview", sure: true, quote: "We invite you to an interview", link: 0 }, TEST_MAIL).kind, null, "made-up sentence");
  assert.equal(checkVerdict({ label: "test", sure: true, quote: "", link: 0 }, TEST_MAIL).kind, null);
  assert.equal(checkVerdict({ label: "hack", sure: true, quote: q, link: 0 }, TEST_MAIL).kind, null);
  assert.equal(checkVerdict({ label: "test", sure: true, quote: q, link: 9 }, TEST_MAIL).url, null, "a link that is not in the mail");
});

test("the model call: key in the header, mail as data, unreadable answer means no label, a failed service throws", async () => {
  let seen;
  const ok = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ label: "none", sure: true, quote: "", link: 0 }) }] } }] }) }; };
  assert.equal((await readMail(TEST_MAIL, { fetchImpl: ok, apiKey: "k" })).label, "none");
  assert.equal(seen.init.headers["x-goog-api-key"], "k");
  assert.equal(seen.url.includes("key="), false);
  assert.match(buildPrompt(TEST_MAIL), /1\. https:\/\/assess\.acme\.com\/t\/987/);
  assert.equal((await readMail(TEST_MAIL, { fetchImpl: async () => ({ ok: true, json: async () => ({}) }), apiKey: "k" })).label, "none");
  await assert.rejects(readMail(TEST_MAIL, { fetchImpl: async () => ({ ok: false, status: 503, text: async () => "down" }), apiKey: "k" }), /503/);
});

test("reading mail never uses the site's own (possibly paid) key", () => {
  assert.equal(mailReader({ GEMINI_API_KEY: "paid" }), null);
  assert.equal(typeof mailReader({ AA_MAIL_GEMINI_KEY: "free" }), "function");
});

test("with the reader, a keyword gives no label; the reader's verdict does, and the full text is not stored", async () => {
  const w = world();
  const none = await storeInbound({ ...w, payload: payload({ subject: "Interview for Backend Engineer", text_excerpt: "Your interview is scheduled. https://meet.google.com/abc-defg-hij", meeting_links: ["https://meet.google.com/abc-defg-hij"] }), reader: verdict("none", "") });
  assert.equal(none.event.kind, null);
  assert.equal(none.event.kind_source, "ai_pending");
  assert.equal(w.mailDb.rows("aa_interviews").length, 0);

  const long = "x ".repeat(1500) + "Please join the interview on 24 Nov 2099 at 3:00 PM IST.";
  const st = await storeInbound({ ...w, payload: payload({ text_excerpt: long.slice(0, 2000), text: long, meeting_links: ["https://meet.google.com/abc-defg-hij"] }), reader: verdict("none", "") });
  const saved = await settleMail({ mailDb: w.mailDb, event: st.event, mail: st.pending, reader: verdict("interview", "Please join the interview on 24 Nov 2099", 1) });
  assert.equal(saved.kind, "interview");
  assert.equal(saved.category, "important");
  assert.equal(saved.kind_source, "ai");
  assert.equal(w.mailDb.rows("aa_interviews").length, 1);
  assert.equal("text" in saved || "action_links" in saved, false);
  assert.equal(await settleMail({ mailDb: w.mailDb, event: st.event, mail: st.pending, reader: verdict("offer", "Please join the interview on 24 Nov 2099") }), null, "read once");
});

test("a request with a form gets 'action' and its link; an unauthenticated mail never gets a link", async () => {
  const w = world();
  const text = "Please answer the questionnaire: https://jobs.acme.com/q/55";
  for (const [auth, url] of [[{ dmarc: "pass" }, "https://jobs.acme.com/q/55"], [{ dmarc: "fail" }, null]]) {
    const st = await storeInbound({ ...w, payload: payload({ text_excerpt: text, auth }), reader: verdict("none", "") });
    const saved = await settleMail({ mailDb: w.mailDb, event: st.event, mail: st.pending, reader: verdict("action", "Please answer the questionnaire", 1) });
    assert.equal(saved.kind, "action");
    assert.equal(saved.details.url, url);
  }
});

test("a mail that could not be read is read later and announced; an old one is corrected silently", async () => {
  const w = world();
  const base = { user_id: U, sender: "no-reply@acme.com", subject: "Test", text_excerpt: TEST_MAIL.text_excerpt, category: "important", kind: null, kind_source: "ai_pending", is_human: false, auth_ok: true };
  w.mailDb.rows("aa_mail_events").push(
    { ...base, id: 1, received_at: new Date(Date.now() - 600_000).toISOString() },
    { ...base, id: 2, kind: "interview", received_at: new Date(Date.now() - 20 * 86_400_000).toISOString() });
  w.mailDb.rows("aa_interviews").push({ id: 9, mail_event_id: 2, user_id: U });
  await settlePendingMail({ mailDb: w.mailDb, reader: async () => { throw new Error("down"); } });
  assert.equal(w.mailDb.rows("aa_mail_events").filter((r) => r.kind_source === "ai_pending").length, 2);
  const out = await runMailReader({ ...w.deps, db: w.db, mailDb: w.mailDb, reader: verdict("test", "Please complete the coding test", 1) });
  assert.deepEqual([out.read, out.labelled, out.failed], [2, 2, 0]);
  assert.equal(w.mails.length, 1, "only the new one");
  assert.equal(w.pushes.length, 1);
  assert.equal(w.mailDb.rows("aa_interviews").length, 0, "the false interview is gone");
});

test("announce: push and one email at once; the daily summary does not repeat it; opt-out and failure respected", async () => {
  const w = world();
  const event = { id: 5, user_id: U, kind: "interview", category: "important", company: "Acme", sender: "hr@acme.com", subject: "secret subject", received_at: new Date().toISOString() };
  w.mailDb.rows("aa_mail_events").push({ ...event, alerted_at: null });
  await announceMail({ ...w.deps, db: w.db, mailDb: w.mailDb, event });
  await announceMail({ ...w.deps, db: w.db, mailDb: w.mailDb, event });
  assert.equal(w.mails.length, 1);
  assert.equal(w.mails[0].to, "me@example.com");
  assert.equal(w.mails[0].subject, "Interview invite: Acme");
  assert.match(w.mails[0].html, /https:\/\/x\.test\/autoapply\/inbox\?mail=5/);
  assert.equal(JSON.stringify(w.mails[0]).includes("secret subject"), false);
  const daily = await sendDailyAlerts({ db: w.db, mailDb: w.mailDb, resend: w.deps.resend, now: new Date(Date.now() + 1000) });
  assert.equal(daily.sent, 0);

  const off = world({ alert_prefs: { email: false } });
  off.mailDb.rows("aa_mail_events").push({ ...event, alerted_at: null });
  assert.equal((await sendInstantEmail({ db: off.db, mailDb: off.mailDb, resend: off.deps.resend, event })).skipped, "opted_out");
  const bad = world();
  bad.mailDb.rows("aa_mail_events").push({ ...event, alerted_at: null });
  await sendInstantEmail({ db: bad.db, mailDb: bad.mailDb, resend: { sendEmail: async () => ({ error: true, status: 403 }) }, event });
  assert.equal(bad.mailDb.rows("aa_mail_events")[0].alerted_at, null, "left for the daily summary");
  assert.deepEqual(await announceMail({ ...w.deps, db: w.db, mailDb: w.mailDb, event: { ...event, kind: "recruiter" } }), quiet.push === null ? { push: null, email: null } : null);
});

test("the clean-up of waiting jobs runs, and the wallet notices no longer crash", async () => {
  const errors = [];
  const real = console.error;
  console.error = (...a) => errors.push(a.join(" "));
  try {
    const db = createFakeDb({});
    const resend = { sendEmail: async () => ({ id: "x" }) };
    await runWalletFundsNotices({ db, resend, getAuthEmail: async () => null });
    const out = await runNeedsYouJobs({ db, resend, getAuthEmail: async () => null });
    assert.ok("closed" in out && "verified" in out);
  } finally { console.error = real; }
  assert.equal(errors.some((e) => /is not defined/.test(e)), false, errors.join("\n"));
});

const invite = ({ uid = "ev-1", start = "20991201T090000Z", method = "REQUEST", seq = 0, status = "CONFIRMED" } = {}) =>
  `BEGIN:VCALENDAR\nMETHOD:${method}\nBEGIN:VEVENT\nUID:${uid}\nSEQUENCE:${seq}\nSTATUS:${status}\nDTSTART:${start}\nSUMMARY:Interview: Backend Engineer - Acme\nEND:VEVENT\nEND:VCALENDAR`;
for (const column of [true, false]) {
  test(`calendar invites: a new time replaces the old interview, a cancellation removes it (ics_uid column: ${column})`, async (t) => {
    t.mock.method(console, "warn", () => {});
    const w = world();
    if (!column) {
      const from = w.mailDb.from;
      w.mailDb.from = (table) => {
        const b = from(table);
        if (table !== "aa_interviews") return b;
        const missing = { data: null, error: { code: "PGRST204", message: "Could not find the 'ics_uid' column of 'aa_interviews'" } };
        const { insert, select } = b;
        b.insert = (r) => ("ics_uid" in r ? { select: () => ({ single: async () => missing }) } : insert(r));
        b.select = (c) => { select(c); if (/ics_uid/.test(c || "")) b.then = (ok) => Promise.resolve(missing).then(ok); return b; };
        return b;
      };
    }
    const send = (ics, subject = "Invitation: Interview with Acme", more = {}) => storeInbound({ ...w, payload: payload({ from: "jane@acme.com", subject, text_excerpt: "Interview for Backend Engineer", ics, is_human: true, ...more }) });
    const times = () => w.mailDb.rows("aa_interviews").map((r) => r.starts_at);
    assert.ok((await send(invite())).interview);
    await send(invite({ start: "20991202T090000Z", seq: 1 }), "Updated invitation: Interview with Acme");
    assert.deepEqual(times(), ["2099-12-02T09:00:00.000Z"]);
    const cancel = invite({ start: "20991202T090000Z", seq: 2, method: "CANCEL", status: "CANCELLED" });
    const off = await send(cancel, "Canceled event: Interview with Acme");
    assert.deepEqual([off.category, off.kind, off.interview], ["important", "recruiter", null]);
    assert.deepEqual(times(), []);
  });
}

test("a cancellation of another meeting, or an unauthenticated one, removes nothing; the AI cannot turn one into an interview", async () => {
  const w = world();
  const send = (ics, more = {}) => storeInbound({ ...w, payload: payload({ from: "jane@acme.com", subject: "Interview with Acme", text_excerpt: "Interview for Backend Engineer", ics, is_human: true, ...more }) });
  await send(invite());
  await send(invite({ uid: "ev-2", start: "20991205T090000Z", method: "CANCEL" }));
  await send(invite({ method: "CANCEL" }), { auth: { dmarc: "fail", spf: "fail", dkim: "fail" } });
  assert.equal(w.mailDb.rows("aa_interviews").length, 1);
  const event = { ...w.mailDb.rows("aa_mail_events").at(-1), id: 99, dedupe_key: "k99", auth_ok: true, kind_source: "ai_pending", subject: "Canceled event: Interview with Acme", text_excerpt: "Your interview is scheduled" };
  w.mailDb.rows("aa_mail_events").push(event);
  const saved = await settleMail({ mailDb: w.mailDb, event, reader: verdict("interview", "Your interview is scheduled") });
  assert.equal(saved.kind, "recruiter");
  assert.equal(w.mailDb.rows("aa_interviews").length, 1);
});
