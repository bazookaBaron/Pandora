/**
 * Structured details for Test and Offer mail (Interview mail has its own table, aa_interviews: interview.js).
 * Pure; stored as aa_mail_events.details (jsonb, sql/mail/08_mail_details.sql).
 *
 *   extractAssessment(mail) -> { type: 'assessment', company, role, platform, test_url, deadline_at, deadline_text,
 *                                deadline_has_time, duration_min }
 *   extractOffer(mail)      -> { type: 'offer', company, role, ctc_text, joining_date, joining_text, respond_by,
 *                                respond_text }
 *   extractDetails(mail, kind) -> one of the above for kind 'assessment' / 'offer', else null.
 *
 * mail: { subject, text_excerpt|text, links, test_links, received_at, company, sender, from_name }
 */
import { companyFromMail } from "./classify.js";
import { TEST_HOST_RE } from "./kindEvidence.js";
import { findDateAfter, findRole } from "./interview.js";

const PLATFORMS = [
  ["HackerRank", /hackerrank/i], ["Codility", /codility/i], ["HackerEarth", /hacker ?earth/i], ["Mettl", /mettl/i],
  ["iMocha", /imocha|interviewmocha/i], ["SHL", /\bshl(?:direct)?\b/i], ["CodeSignal", /codesignal/i], ["TestGorilla", /testgorilla/i],
  ["DevSkiller", /devskiller/i], ["Coderbyte", /coderbyte/i], ["HireVue", /hirevue/i], ["CoCubes", /cocubes/i], ["Talview", /talview/i],
  ["TestDome", /testdome/i], ["Adaface", /adaface/i], ["Xobin", /xobin/i], ["Wheebox", /wheebox/i], ["Glider", /glider\.ai|\bglider\b/i],
  ["Qualified", /qualified\.io/i], ["AMCAT", /amcat|aspiringminds/i],
];
const URL_G = /https?:\/\/[^\s"'<>]+/gi;
const TEST_URL_HINT = /\/(?:tests?|t|c|challenges?|assessments?|invite|candidate|authenticateKey|exam|attempt|start|take)\b|[?&](?:token|invite|key|b)=/i;
const SKIP_URL = /unsubscribe|privacy|preferences|\.(?:png|jpe?g|gif|svg)\b|\/(?:blog|careers|jobs|about|help|support|faq)\b/i;
const trimUrl = (u) => String(u).replace(/&amp;/g, "&").replace(/[).,;:!\]>]+$/, "");

const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : []);
const bodyOf = (m) => String(m.text_excerpt ?? m.text ?? "");

function safeUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : null;
  } catch {
    return null;
  }
}

export function findPlatform(...texts) {
  const hay = texts.flat().filter(Boolean).join("\n");
  const hit = PLATFORMS.find(([, re]) => re.test(hay));
  return hit ? hit[0] : null;
}

/** The link that starts the test: a test-platform link first, then a link that looks like a test link. */
export function findTestUrl({ test_links = [], links = [], body = "" } = {}) {
  const fromBody = [...String(body || "").matchAll(URL_G)].map((m) => trimUrl(m[0]));
  const all = [...strList(test_links), ...strList(links), ...fromBody].map(trimUrl).filter((u) => !SKIP_URL.test(u));
  const pick = all.find((u) => TEST_HOST_RE.test(u)) || all.find((u) => TEST_URL_HINT.test(u));
  return pick ? safeUrl(pick) : null;
}

const DEADLINE_CUE = /\b(?:deadline|due (?:by|on|date)|complete (?:it|this|the (?:test|assessment|task|challenge)) (?:by|before|on or before)|(?:submit|finish|attempt|take) (?:it |this |the (?:test|assessment|task|challenge|assignment) |your solution )?(?:by|before|on or before)|expires? (?:on|at)?|expiry(?: date)?|valid (?:till|until|up ?to)|link (?:is )?(?:active|valid|open) (?:till|until)|available (?:till|until)|no later than|by|before|within|in the next)\b\s*:?/i;
const DURATION = /\b(?:duration|time limit|timed|(?:test|assessment|challenge|exam|task) (?:is|will be|runs? for)|it (?:will )?takes?|will take|lasts?|allotted time|you(?:'ll| will)? (?:have|get))\b[^.\n]{0,25}?\b(\d{1,3}(?:\.\d)?)\s*(minutes?|mins?|hours?|hrs?)\b|\b(\d{2,3})[- ]minutes?\s+(?:test|assessment|challenge|round|exam)\b/i;

export function findDuration(body) {
  const m = DURATION.exec(String(body || "").replace(/https?:\/\/\S+/g, " "));
  if (!m) return null;
  if (m[3]) return Number(m[3]);
  const n = Number(m[1]);
  const v = /^h/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
  return v > 0 && v <= 600 ? v : null;
}

export function extractAssessment(m = {}) {
  const subject = String(m.subject || "");
  const body = bodyOf(m);
  const links = strList(m.links);
  const testLinks = strList(m.test_links);
  const testUrl = findTestUrl({ test_links: testLinks, links, body });
  const company = m.company || companyFromMail({ sender: m.sender, from_name: m.from_name, subject }) || null;
  const deadline = findDateAfter(`${subject}\n${body}`, DEADLINE_CUE, { receivedAt: m.received_at, relative: true });
  return {
    type: "assessment",
    company,
    role: findRole(subject, body, company),
    platform: findPlatform(testUrl, testLinks, subject, body),
    test_url: testUrl,
    deadline_at: deadline ? deadline.at : null,
    deadline_text: deadline ? deadline.text : null,
    deadline_has_time: deadline ? deadline.has_time : false,
    duration_min: findDuration(body),
  };
}

const CTC = /\b(?:ctc|cost to (?:the )?company|total (?:annual )?compensation|annual (?:compensation|salary|package|ctc|base)|base (?:salary|pay)|fixed (?:pay|salary|compensation|component)|gross (?:salary|annual)|salary|package|compensation)\b[^.\n]{0,40}?((?:INR|Rs\.?|₹|USD|US\$|\$|EUR|€|GBP|£|SGD|AED)\s?[\d,]+(?:\.\d+)?(?:\s?(?:lakhs?|lacs?|LPA|L\b|crores?|cr\b|k\b|K\b|million|mn|M\b))?(?:\s?(?:per annum|p\.?a\.?|\/\s?(?:year|yr|annum)|annually|per year|LPA))?|\d{1,3}(?:\.\d{1,2})?\s?(?:LPA|lakhs?(?: per annum)?|lacs?(?: per annum)?))/i;
const JOIN_CUE = /\b(?:date of joining|joining date|doj|start(?:ing)? date|your (?:first|start) day(?: will be| is)?|(?:join|joining) (?:us )?(?:on|from|by)|commence(?:ment)?(?: date)?(?: on)?)\b\s*(?:is|will be)?\s*:?/i;
const RESPOND_CUE = /\b(?:accept(?:ance)?(?: of)?(?: (?:this|the|your) offer)?(?: (?:by|before|no later than))|(?:respond|reply|revert|confirm|sign(?: and return)?)(?: (?:to )?(?:this|the) offer)?(?: (?:by|before|no later than|within))|offer (?:is )?valid (?:till|until|up ?to)|valid (?:till|until)|(?:this )?offer (?:will )?expires?(?: on)?|deadline(?: to accept)?)\b\s*:?/i;
const OFFER_ROLE = [
  /\b(?:offer(?: you)?|offer letter|appoint(?:ment)?(?: you)?)\b[^.\n]{0,40}?\b(?:position|role|post|designation) (?:of|as)\s+(?:an? |the )?([^.,;\n(]{2,60})/i,
  /\b(?:designation|position|role|job title)\s*:\s*([^\n]{2,60})/i,
  /\b(?:to join|join (?:us|our team)|joining)\s+(?:us\s+)?as\s+(?:an? |the )?([A-Z][\w /&+.-]{2,50}?)(?=\s+(?:at|with|in|on|from)\b|[.,;\n]|$)/,
];

export function extractOffer(m = {}) {
  const subject = String(m.subject || "");
  const body = bodyOf(m);
  const all = `${subject}\n${body}`;
  const company = m.company || companyFromMail({ sender: m.sender, from_name: m.from_name, subject }) || null;
  let role = null;
  for (const re of OFFER_ROLE) {
    const r = re.exec(all);
    if (r) {
      role = r[1].replace(/\s+(?:at|with)\s+.+$/i, "").replace(/[.,:;!\s]+$/, "").trim();
      if (role.length >= 2 && role.length <= 70) break;
      role = null;
    }
  }
  role = role || findRole(subject, body, company);
  const ctc = CTC.exec(all.replace(/https?:\/\/\S+/g, " "));
  const join = findDateAfter(all, JOIN_CUE, { receivedAt: m.received_at, within: 50 });
  const respond = findDateAfter(all, RESPOND_CUE, { receivedAt: m.received_at, within: 60, relative: true });
  return {
    type: "offer",
    company,
    role,
    ctc_text: ctc ? ctc[1].replace(/\s+/g, " ").trim().slice(0, 60) : null,
    joining_date: join ? join.date : null,
    joining_text: join ? join.text : null,
    respond_by: respond ? respond.at : null,
    respond_text: respond ? respond.text : null,
  };
}

export function extractDetails(m, kind) {
  if (kind === "assessment") return extractAssessment(m);
  if (kind === "offer") return extractOffer(m);
  return null;
}
