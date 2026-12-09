/** Inbox Interview / Test / Offer boards: items and Upcoming / Needs action / Past grouping (pure). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildItems, groupItems, fmtCountdown, fmtRelative } from "../src/pages/autoapply/inboxItems.js";

const NOW = Date.parse("2026-11-22T06:00:00Z");
const ago = (d) => new Date(NOW - d * 86400000).toISOString();
const ahead = (h) => new Date(NOW + h * 3600000).toISOString();

test("interviews: time set -> Upcoming / Past; no time -> Needs action with Pick a time, stale -> Past", () => {
  const mails = [1, 2, 3, 4, 5].map((id) => ({ id, kind: "interview", company: "Acme", received_at: ago(1), read_at: null }));
  mails[4].received_at = ago(40);
  const ivs = [
    { mail_event_id: 1, starts_at: ahead(26), meeting_url: "https://meet.google.com/abc-defg-hij", meeting_provider: "google_meet", round: "Round 2", interview_type: "technical", duration_min: 45 },
    { mail_event_id: 2, starts_at: ahead(-30) },
    { mail_event_id: 3, starts_at: null, schedule_url: "https://calendly.com/acme/30" },
  ];
  const items = buildItems("interview", mails, ivs, NOW);
  const g = groupItems(items);
  assert.deepEqual(g.upcoming.map((i) => i.id), [1]);
  assert.deepEqual(g.action.map((i) => i.id).sort(), [3, 4]);
  assert.deepEqual(g.past.map((i) => i.id).sort(), [2, 5]);
  const up = g.upcoming[0];
  assert.equal(up.action.label, "Join");
  assert.deepEqual(up.facts, ["Round 2", "Technical", "45 min", "Google Meet"]);
  assert.equal(items.find((i) => i.id === 3).action.label, "Pick a time");
  assert.equal(items.find((i) => i.id === 4).hint, "Reply with your availability");
});

test("tests: deadline countdown, Start test link, past when closed", () => {
  const mails = [
    { id: 1, kind: "assessment", received_at: ago(1), details: { platform: "HackerRank", test_url: "https://www.hackerrank.com/tests/a", deadline_at: ahead(50), duration_min: 90 } },
    { id: 2, kind: "assessment", received_at: ago(5), details: { deadline_at: ahead(-1) } },
    { id: 3, kind: "assessment", received_at: ago(1), details: null },
    { id: 4, kind: "interview", received_at: ago(1) },
  ];
  const g = groupItems(buildItems("assessment", mails, [], NOW));
  assert.deepEqual(g.action.map((i) => i.id), [1, 3], "closest deadline first, no deadline after");
  assert.deepEqual(g.past.map((i) => i.id), [2]);
  assert.equal(g.action[0].action.label, "Start test");
  assert.deepEqual(g.action[0].facts, ["HackerRank", "90 min"]);
  assert.equal(g.action[1].hint, "Test link is in the mail");
  assert.equal(fmtCountdown(ahead(50), NOW), "2 d 2 h left");
  assert.equal(fmtCountdown(ahead(-1), NOW), "Closed");
});

test("offers: CTC, joining date, reply-by", () => {
  const mails = [{ id: 1, kind: "offer", company: "Globex", received_at: ago(2), details: { role: "Analyst", ctc_text: "INR 18 LPA", joining_date: "2027-01-04", respond_by: ahead(72) } }];
  const [it] = buildItems("offer", mails, [], NOW);
  assert.equal(it.group, "action");
  assert.equal(it.role, "Analyst");
  assert.equal(it.facts[0], "CTC INR 18 LPA");
  assert.match(it.facts[1], /^Joins /);
  assert.equal(fmtRelative(ahead(3), NOW), "in 3 h");
  assert.equal(fmtRelative(ahead(-48), NOW), "2 d ago");
});
