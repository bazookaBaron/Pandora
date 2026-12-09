/**
 * Stage 3 of the Inbox kind tagger (classify.js): strict evidence for the Interview / Test / Offer tabs. Pure.
 *   detectKind  which of interview / assessment / offer the mail REALLY is, from concrete evidence only:
 *               a calendar invite, a meeting link + a time, "interview" + a date/time / scheduling link / explicit
 *               invitation / availability ask; a test-platform link, a platform + invite / deadline, a test phrase +
 *               link / deadline; an offer letter or an offer being made. A bare keyword is never enough.
 *   vetoKind    true when a mail the earlier stages confirmed is really a newsletter / webinar / prep content, a
 *               completed test, or a marketing "offer".
 * Labelled examples: test/fixtures/mail-kinds.mjs.
 */
import { findDateTime, findScheduleLink } from "./interview.js";

// Offer: an offer letter / an offer being made. Not "we offer great benefits", not a discount, not a job digest.
const OFFER_RE = [
  /\boffer letter\b/i, /\b(?:letter|offer) of (?:offer|employment|appointment|intent)\b/i, /\bemployment offer\b/i, /\bjob offer\b/i,
  /\b(?:pleased|happy|delighted|excited|thrilled|glad) to (?:offer you|extend (?:to you |you )?(?:an?|the|this|our) (?:formal |official |written |verbal |final )?offer)\b/i,
  /\b(?:extend(?:ing|ed)?|mak(?:e|ing)|made|roll(?:ing|ed)? out|releas(?:e|ing|ed)) (?:you )?(?:an?|the|our|this|your) (?:formal |official |written |verbal |final )?offer\b/i,
  /\boffer (?:for|of) the (?:position|role|post)\b/i, /\boffer (?:acceptance|rollout|roll-out)\b/i,
  /\b(?:accept|sign|countersign|review) (?:the|your|this) (?:attached |formal |written )?offer\b/i,
];
const OFFER_NEG = /\b(?:unable|not able|cannot|can'?t|won'?t be able|not in a position) to (?:make|extend|offer)\b|\b(?:special|limited[- ]time|exclusive|introductory|festive|holiday|launch|early[- ]bird|best|great) offers?\b|\b\d{1,2}% off\b|\bcoupon\b|\bpromo(?:tional)? code\b|\bcashback\b/i;

// Test: an online assessment / coding test / take-home invite, on a known platform or with a link or deadline.
const TEST_PLATFORM = /\b(hackerrank|codility|hacker ?earth|mettl|imocha|shl|codesignal|testgorilla|devskiller|coderbyte|hirevue|cocubes|talview|testdome|adaface|xobin|wheebox|glider|qualified\.io|amcat|aon assessment|interviewmocha)\b/i;
export const TEST_HOST_RE = /\b(?:[\w-]+\.)*(?:hackerrank\.com|codility\.com|hackerearth\.com|mettl\.com|imocha\.io|interviewmocha\.com|shl\.com|shldirect\.com|codesignal\.com|testgorilla\.com|devskiller\.com|coderbyte\.com|hirevue\.com|cocubes\.com|talview\.com|testdome\.com|adaface\.com|xobin\.com|wheebox\.com|glider\.ai|qualified\.io|myamcat\.com|aspiringminds\.com)\b/i;
const TEST_PHRASE = /\b(?:online|coding|technical|aptitude|cognitive|programming|skills?|hiring|pre-?employment|psychometric|written|domain) (?:assessment|test|challenge|exercise|round)\b|\b(?:assessment|test|challenge) (?:link|invit(?:e|ation)|url)\b|\btake[- ]home (?:assignment|test|exercise|challenge|task|project)\b|\b(?:assignment|assessment)\b(?=[^.\n]{0,60}\b(?:submit|complete|deadline|due)\b)/i;
const TEST_INVITE = /\b(?:invit(?:e|ed|es|ing|ation)|complete|take|attempt|start|begin|finish|submit|access|log ?in to)\b/i;
const DEADLINE = /\b(?:deadline|due (?:by|on|date)|expires?|expiry|valid (?:till|until|for)|before|by|within \d{1,3} ?(?:hours?|hrs?|days?)|no later than|available (?:till|until))\b/i;
const TEST_DONE = /\b(?:thank(?:s| you) for (?:completing|taking|attempting|submitting)|(?:you have|you've) (?:completed|submitted)|(?:assessment|test) (?:results?|report|score|completed|submitted|received))\b/i;

// Interview: a calendar invite, a meeting link with a time, or "interview" with a time / a scheduling link / an
// explicit invitation or an ask for availability. Not "we will contact you for an interview if shortlisted".
const INTERVIEW_WORD = /\binterview(?:s|ing|ed)?\b/i;
const INTERVIEW_INVITE = [
  /\binterview (?:invit(?:e|ation)|request|schedul(?:e|ed|ing)|confirm(?:ation|ed)|slots?|reminder|details|call|round)\b/i,
  /\binvit(?:e|es|ing|ation)\b[^.\n]{0,40}\b(?:to|for)\b[^.\n]{0,30}\binterview\b/i,
  /\b(?:schedul(?:e|ed|ing)|book(?:ed)?|set up|arrang(?:e|ed)|confirm(?:ed)?|lin(?:e|ed) up)\b[^.\n]{0,40}\binterview\b/i,
  /\binterview\b[^.\n]{0,40}\b(?:is|has been) (?:scheduled|confirmed|booked|rescheduled)\b/i,
];
const AVAILABILITY = /\b(?:share|send|provide|let (?:us|me) know|confirm|tell (?:us|me)|reply with|respond with)\b[^.\n]{0,25}\b(?:availability|available (?:times?|slots?|dates?)|convenient time|preferred (?:time|slot|date))\b|\b(?:pick|choose|select|book) (?:a|your|an? (?:convenient|suitable|preferred)) (?:time|slot|date)\b|\bwhat times? (?:work|suits?)\b|\bare you available\b|\bwhen (?:are|would) you (?:be )?(?:free|available)\b/i;
const CONDITIONAL = /\bif (?:you are |you're )?(?:shortlisted|selected|successful|your (?:profile|application) (?:is|gets) (?:shortlisted|selected))\b|\bwill (?:be in touch|contact you|reach out)\b[^.\n]{0,60}\binterview\b/i;
const RELATIVE_TIME = /\b(?:today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b[^.\n]{0,30}?\b\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?![a-z])/i;
// Newsletters, job alerts, webinars and prep content: never an interview / test / offer.
const NEWSLETTER = /\b(?:newsletter|job alerts?|jobs? (?:digest|recommendations?)|recommended (?:jobs|for you)|jobs you (?:may|might)|new jobs (?:for you|matching)|webinar|masterclass|career fair|hiring event|walk-?in drive|(?:interview|coding|test) (?:tips|questions|prep(?:aration)?|guide|practice)|how to (?:ace|prepare|crack)|mock (?:interview|test))\b/i;
const MEETING_RE = /(zoom\.us\/(?:j|my|w|s)\/|meet\.google\.com\/[a-z]|teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet|webex\.com\/(?:meet|join)|chime\.aws\/\d)/i;
const URL_RE = /https?:\/\/[^\s"'<>]+/i;

const any = (list, s) => list.some((re) => re.test(s));

/** True when the text names a concrete date + time ("24 Nov at 3 PM IST", "Tomorrow at 11 am"). */
export function hasDateTime(text, receivedAt) {
  const s = String(text || "").replace(/https?:\/\/\S+/g, " ");
  if (RELATIVE_TIME.test(s)) return true;
  return !!findDateTime(s, { receivedAt: receivedAt || new Date().toISOString() });
}

/** True for a clear rejection that does not also invite to an interview / assessment / offer. */
/**
 * Which of offer / assessment / interview the mail REALLY is, or null. Every rule needs concrete evidence (an
 * invite phrase, a link, a deadline, a time); a keyword alone ("Interview", "assessment", "offer") is not enough.
 * @returns {{offer: boolean, assessment: boolean, interview: boolean, kind: 'offer'|'assessment'|'interview'|null}}
 */
export function detectKind({ subject = "", body = "", links = [], meeting_links = [], test_links = [], hasIcs = false, received_at = null } = {}) {
  const subj = String(subject || "");
  const text = String(body || "");
  const all = `${subj}\n${text}`;
  const linkText = [...links, ...meeting_links, ...test_links].filter((x) => typeof x === "string").join("\n");
  const out = { offer: false, assessment: false, interview: false, kind: null };
  if (NEWSLETTER.test(all) && !hasIcs) return out;

  out.offer = any(OFFER_RE, all) && !OFFER_NEG.test(all);

  const testLink = test_links.length > 0 || TEST_HOST_RE.test(linkText) || TEST_HOST_RE.test(text);
  const anyLink = !!linkText || URL_RE.test(text);
  const deadline = DEADLINE.test(all);
  if (!TEST_DONE.test(all)) {
    out.assessment = testLink
      || (TEST_PLATFORM.test(all) && (TEST_INVITE.test(all) || deadline))
      || (TEST_PHRASE.test(all) && (anyLink || deadline));
  }

  const meeting = meeting_links.some((l) => MEETING_RE.test(l)) || MEETING_RE.test(all);
  const schedule = !!findScheduleLink(linkText, text);
  const when = hasDateTime(all, received_at);
  const word = INTERVIEW_WORD.test(all);
  if (hasIcs) out.interview = true;
  else if (meeting && (word || when)) out.interview = true;
  else if (word && !CONDITIONAL.test(all)) out.interview = when || schedule || any(INTERVIEW_INVITE, all) || AVAILABILITY.test(all);
  else if (word && CONDITIONAL.test(all)) out.interview = when || schedule;

  const order = ["offer", "assessment", "interview"];
  const hits = order.filter((k) => out[k]);
  if (hits.length > 1) {
    const inSubject = { offer: /\boffer\b/i, assessment: /\b(?:assessment|test|challenge|assignment|take[- ]home)\b|hackerrank|codility|hackerearth|mettl|imocha|shl\b|codesignal/i, interview: INTERVIEW_WORD };
    out.kind = hits.find((k) => inSubject[k].test(subj)) || hits[0];
  } else out.kind = hits[0] || null;
  return out;
}


/** A mail the first two stages confirmed that is really a newsletter / webinar, a finished test or a marketing offer. */
export function vetoKind(kind, { subject = "", body = "", hasIcs = false } = {}) {
  const all = `${subject}\n${body}`;
  if (hasIcs) return false;
  if (NEWSLETTER.test(all)) return true;
  if (kind === "assessment") return TEST_DONE.test(all);
  if (kind === "offer") return OFFER_NEG.test(all);
  return false;
}
