/**
 * Inbox Interview / Test / Offer tabs: the stricter classifier (labelled set in fixtures/mail-kinds.mjs), the Test /
 * Offer details extractor, and the reverify backfill (promotion pass + details). Pure / in-memory. Run: npm run test:autoapply
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { classifyMail } from "../lib/autoapply/classify.js";
import { detectKind } from "../lib/autoapply/kindEvidence.js";
import { extractAssessment, extractOffer, extractDetails, findTestUrl, findDuration } from "../lib/autoapply/mailDetails.js";
import { findDateAfter } from "../lib/autoapply/interview.js";
import { reverifyMail } from "../lib/autoapply/mailJobs.js";
import { POSITIVE, NEGATIVE, RECEIVED_AT } from "./fixtures/mail-kinds.mjs";
import { createFakeDb } from "./fixtures/fakeSupabase.mjs";

const TAB = new Set(["interview", "assessment", "offer"]);
const run = ({ subject, text, name: _n, expect: _e, ...rest }) => classifyMail({ subject, text_excerpt: text, received_at: RECEIVED_AT, ...rest });
const tabKind = (r) => (TAB.has(r.kind) ? r.kind : null);

test("labelled set: every positive lands in its tab, as important", () => {
  for (const c of POSITIVE) {
    const r = run(c);
    assert.equal(tabKind(r), c.expect, c.name);
    assert.equal(r.category, "important", c.name);
    assert.equal(r.retention_days, null, `${c.name}: kept`);
  }
});

test("labelled set: no negative lands in Interview / Test / Offer", () => {
  for (const c of NEGATIVE) assert.equal(tabKind(run(c)), null, c.name);
});

test("labelled set: negatives keep their other categories", () => {
  const byName = Object.fromEntries(NEGATIVE.map((c) => [c.name, run(c)]));
  assert.equal(byName["rejection after interview"].category, "rejected");
  assert.equal(byName["confirmation, conditional interview"].category, "received");
  assert.equal(byName["verification code"].category, "code");
  assert.equal(byName["discount offer"].category, "other");
  assert.equal(byName["next steps, no invite"].category, "important", "next steps stays kept, just not in a tab");
});

test("detectKind: evidence rules", () => {
  // interview needs a time, a scheduling / meeting link, an invite phrase or an ask for availability
  assert.equal(detectKind({ subject: "Interview" }).kind, null);
  assert.equal(detectKind({ subject: "Interview", body: "Your interview is on 2 Dec 2026 at 10:30 AM IST.", received_at: RECEIVED_AT }).kind, "interview");
  assert.equal(detectKind({ subject: "Interview", body: "Book here", links: ["https://calendly.com/acme/interview"] }).kind, "interview");
  assert.equal(detectKind({ subject: "Chat", meeting_links: ["https://zoom.us/j/1"], body: "See you on 3 Dec 2026 at 4 PM", received_at: RECEIVED_AT }).kind, "interview");
  assert.equal(detectKind({ subject: "Webinar", meeting_links: ["https://zoom.us/j/1"], body: "Join our webinar" }).kind, null, "a meeting link alone is not an interview");
  assert.equal(detectKind({ subject: "x", hasIcs: true }).kind, "interview");
  // test needs a platform link, a platform + invite / deadline, or a test phrase + link / deadline
  assert.equal(detectKind({ subject: "Coding test", body: "We use coding tests in our process." }).kind, null);
  assert.equal(detectKind({ subject: "Coding test", body: "Take the coding test here: https://x.example.com/t/1" }).kind, "assessment");
  assert.equal(detectKind({ subject: "Hi", test_links: ["https://www.hackerrank.com/tests/a"] }).kind, "assessment");
  // offer needs an offer letter / an offer being made
  assert.equal(detectKind({ subject: "Benefits", body: "We offer health insurance and stock options." }).kind, null);
  assert.equal(detectKind({ subject: "Offer", body: "Please find attached your offer letter." }).kind, "offer");
  // both: the subject decides
  assert.equal(detectKind({ subject: "Online assessment before your interview", body: "Complete the HackerRank test by 30 Nov 2026; your interview follows.", received_at: RECEIVED_AT }).kind, "assessment");
  assert.equal(detectKind({ subject: "Interview on 2 Dec", body: "Your interview is on 2 Dec 2026 at 3 PM on HackerRank CodePair. Please complete it by 2 Dec.", received_at: RECEIVED_AT }).kind, "interview");
});

test("details: assessment platform, link, deadline, duration", () => {
  const a = extractAssessment({
    subject: "HackerRank test invitation from Acme", sender: "noreply@hackerrank.com", from_name: "Acme",
    text_excerpt: "Start: https://www.hackerrank.com/tests/abc123/login?b=xyz The test is 90 minutes. Complete it by 28 Nov 2026, 6:00 PM IST.",
    received_at: RECEIVED_AT,
  });
  assert.equal(a.platform, "HackerRank");
  assert.equal(a.test_url, "https://www.hackerrank.com/tests/abc123/login?b=xyz");
  assert.equal(a.deadline_at, "2026-11-28T12:30:00.000Z");
  assert.equal(a.deadline_has_time, true);
  assert.equal(a.duration_min, 90);
  assert.equal(a.company, "Acme");
  // relative deadline from the time the mail arrived
  const r = extractAssessment({ subject: "Codility task", text_excerpt: "Please complete the Codility task within 48 hours.", received_at: RECEIVED_AT });
  assert.equal(r.deadline_at, "2026-11-22T06:00:00.000Z");
  // date only: the end of that day, India time
  const d = extractAssessment({ subject: "Take-home", text_excerpt: "Submit your solution by 27 Nov 2026.", received_at: RECEIVED_AT });
  assert.equal(d.deadline_at, "2026-11-27T18:29:00.000Z");
  assert.equal(d.deadline_has_time, false);
  assert.equal(findTestUrl({ body: "Blog https://www.hackerrank.com/blog/x and logo https://cdn.x.com/a.png" }), null);
  assert.equal(findDuration("You will have 1.5 hours."), 90);
  assert.equal(findDuration("Reply within 48 hours."), null, "a reply window is not a test duration");
});

test("details: offer role, CTC, joining date, respond-by", () => {
  const o = extractOffer({
    subject: "Offer letter - Globex", sender: "hr@globex.com",
    text_excerpt: "We are pleased to offer you the position of Product Analyst at Globex. Your annual CTC will be INR 18,00,000 per annum. Date of joining: 4 January 2027. Please accept the offer by 30 Nov 2026.",
    received_at: RECEIVED_AT,
  });
  assert.equal(o.role, "Product Analyst");
  assert.equal(o.ctc_text, "INR 18,00,000 per annum");
  assert.equal(o.joining_date, "2027-01-04");
  assert.equal(o.respond_by, "2026-11-30T18:29:00.000Z");
  assert.equal(o.company, "Globex");
  assert.equal(extractOffer({ subject: "Offer", text_excerpt: "Your offer letter is attached. Package: 24 LPA." }).ctc_text, "24 LPA");
  assert.equal(extractDetails({ subject: "x" }, "interview"), null);
  assert.equal(extractDetails({ subject: "x" }, null), null);
});

test("findDateAfter: cue, then date; nothing without a cue", () => {
  assert.equal(findDateAfter("Deadline: 5 Dec 2026 at 11:59 PM IST", /deadline:/i).at, "2026-12-05T18:29:00.000Z");
  assert.equal(findDateAfter("We met on 5 Dec 2026", /deadline:/i), null);
});

// ── reverify backfill: promotion pass, details, guards ──────────────────────
function seed() {
  const base = { user_id: "u1", sender: "careers@simcorp.com", from_name: null, codes: [], links: [], is_human: false, received_at: RECEIVED_AT, expires_at: null, has_attachments: false, company: null };
  const rows = [
    { id: 1, ...base, subject: "Interview", text_excerpt: "Thank you for your interest in SimCorp.", category: "important", kind: "interview" },
    { id: 2, ...base, subject: "Interview invitation - Data Engineer", text_excerpt: "We would like to invite you to an interview. Please share your availability.", category: "important", kind: null },
    { id: 3, ...base, sender: "talent@acme.com", subject: "HackerRank test", text_excerpt: "Start: https://www.hackerrank.com/tests/a Complete it by 28 Nov 2026.", category: "important", kind: "assessment" },
    { id: 4, ...base, subject: "Join our webinar", text_excerpt: "Join our hiring webinar on Zoom on 5 Dec 2026 at 6 PM: https://zoom.us/j/555", category: "important", kind: "interview" },
    { id: 5, ...base, subject: "Invitation: Technical round", text_excerpt: "See invite", category: "important", kind: "interview" },
    { id: 6, ...base, subject: "Thanks for applying", text_excerpt: "We received your application.", category: "received", kind: null, expires_at: "2026-12-20T06:00:00Z" },
    { id: 7, ...base, sender: "hr@globex.com", subject: "Your offer letter", text_excerpt: "Please find attached your offer letter. Accept by 30 Nov 2026.", category: "other", kind: null },
  ];
  // id 5: its interview row came from a calendar invite, which is not stored on the mail
  return createFakeDb({
    aa_mail_events: rows,
    aa_interviews: [
      { id: 50, mail_event_id: 5, user_id: "u1", source: "ics", meeting_url: null },
      { id: 51, mail_event_id: 1, user_id: "u1", source: "text", meeting_url: null },
    ],
  });
}

test("reverifyMail: dry run writes nothing; reports demotions and promotions", async () => {
  const mailDb = seed();
  const before = JSON.stringify(mailDb.rows("aa_mail_events"));
  const { stats, changes } = await reverifyMail({ mailDb });
  assert.equal(JSON.stringify(mailDb.rows("aa_mail_events")), before);
  const by = Object.fromEntries(changes.map((c) => [c.id, c.to]));
  assert.equal(by[2], "important/interview", "promoted: explicit invitation + availability ask");
  assert.equal(by[7], "important/offer", "promoted: offer letter filed as other");
  assert.ok(by[4] && !/interview$/.test(by[4]), "the webinar is no longer an interview");
  assert.equal(by[6], undefined, "a receipt is never promoted or touched");
  assert.equal(stats.kept_unverifiable, 1, "the calendar-invite interview is kept");
  assert.ok(changes.every((c) => !("text_excerpt" in c)), "the diff carries no mail body");
});

test("reverifyMail: apply fills details, creates interview rows, keeps calendar invites; idempotent", async () => {
  const mailDb = seed();
  const { stats } = await reverifyMail({ mailDb, apply: true });
  const by = (id) => mailDb.rows("aa_mail_events").find((r) => r.id === id);
  assert.equal(by(2).kind, "interview");
  assert.equal(by(3).kind, "assessment");
  assert.equal(by(3).details.platform, "HackerRank");
  assert.equal(by(5).kind, "interview");
  assert.equal(by(6).category, "received");
  assert.deepEqual([by(7).category, by(7).kind], ["important", "offer"]);
  assert.equal(by(7).details.respond_by, "2026-11-30T18:29:00.000Z");
  assert.equal(by(7).expires_at, null);
  assert.equal(mailDb.rows("aa_interviews").filter((r) => r.mail_event_id === 2).length, 1);
  assert.ok(stats.promoted >= 2);
  const again = await reverifyMail({ mailDb, apply: true });
  assert.equal(again.stats.changed, 0, "idempotent");
  assert.equal(again.stats.interviews_created, 0);
});
