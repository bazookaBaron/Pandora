/**
 * Inbound mail from the Email Worker (contract: "Inbound mail").
 *   X-AA-Timestamp: unix seconds
 *   X-AA-Signature: hex(HMAC_SHA256(AA_INBOUND_SECRET, `${ts}.${rawBody}`))
 */
import { checkVerdict, INSTANT_KINDS, MAX_TEXT, needsAiLook } from "./mailAi.js";
import crypto from "node:crypto";
import { classifyMail, mailExpiresAt, companyFromMail } from "./classify.js";
import { extractInterview, isCancelledInvite, parseIcs } from "./interview.js";
import { extractDetails } from "./mailDetails.js";

export const MAX_SKEW_S = 60;

export function signInbound(secret, ts, rawBody) {
  return crypto.createHmac("sha256", secret).update(`${ts}.`).update(rawBody).digest("hex");
}

/** @returns {{ok: true} | {ok: false, code: string}} */
export function verifyInbound({ secret, timestamp, signature, rawBody, nowS = Math.floor(Date.now() / 1000) }) {
  if (!secret) return { ok: false, code: "inbound_unconfigured" };
  const ts = Number(timestamp);
  if (!timestamp || !Number.isFinite(ts) || !/^\d+$/.test(String(timestamp).trim())) return { ok: false, code: "bad_timestamp" };
  if (Math.abs(nowS - ts) > MAX_SKEW_S) return { ok: false, code: "stale_timestamp" };
  const sig = String(signature || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sig)) return { ok: false, code: "bad_signature" };
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""), "utf8");
  const expected = Buffer.from(signInbound(secret, String(timestamp).trim(), body), "hex");
  const got = Buffer.from(sig, "hex");
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return { ok: false, code: "bad_signature" };
  return { ok: true };
}

/** 'first.k7q2.acme@apply.vloombox.in' -> { local: 'first.k7q2.acme', alias: 'first.k7q2', tag: 'acme' } */
export function parseAlias(to) {
  const addr = String(to || "").trim().toLowerCase();
  const m = /<([^>]+)>/.exec(addr);
  const email = (m ? m[1] : addr).trim();
  const local = email.split("@")[0] || "";
  const parts = local.split(".");
  const alias = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : local;
  const tag = parts.length > 2 ? parts.slice(2).join(".") : null;
  return { local, alias, tag };
}

/**
 * Dedupe key for one stored mail (aa_mail_events.dedupe_key, unique: sql/mail/03_mail_dedupe.sql).
 * The Email Worker retries a delivery whose response it never saw (timeout, 5xx after the insert, the D1 retry
 * cron), always with the SAME payload. Key = sha256(recipient local part + Message-ID); a mail without a
 * Message-ID falls back to sha256 of the payload fields that a retry repeats verbatim (raw_key is a fresh R2 key
 * per received mail, so two genuinely different mails never collide). Per recipient: the same message sent to
 * two aliases is two mails.
 */
export function mailDedupeKey(payload) {
  const p = payload || {};
  const { local } = parseAlias(p.to);
  const mid = String(p.message_id || "").trim().replace(/^<|>$/g, "").toLowerCase();
  const material = mid
    ? `mid\n${local}\n${mid}`
    : `raw\n${local}\n${String(p.from || "").toLowerCase()}\n${p.subject ?? ""}\n${p.received_at ?? ""}\n${p.raw_key ?? ""}\n${String(p.text_excerpt ?? "").slice(0, 500)}`;
  return crypto.createHash("sha256").update(material, "utf8").digest("hex");
}

const PASS = (v) => String(v || "").trim().toLowerCase() === "pass";
const domainOf = (addr) => String(addr || "").trim().toLowerCase().replace(/^.*@/, "").replace(/>$/, "");
/** a.example.com is aligned with example.com and vice versa (relaxed alignment, organisational-domain suffix). */
const aligned = (a, b) => !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

/**
 * Was this mail authenticated? `payload.auth` comes from the Email Worker: the verdicts Cloudflare Email Routing
 * wrote ({ spf, dkim, dmarc, dkim_domains: [...], source }). true only for DMARC pass, or — when there is no DMARC
 * verdict at all — a DKIM pass whose signing domain is aligned with the From domain. SPF alone is never enough
 * (it checks the envelope, not the From the user sees). No `auth` (an older worker) -> false.
 */
export function mailAuthOk(payload) {
  const p = payload || {};
  const a = p.auth;
  if (!a || typeof a !== "object") return false;
  const dmarc = String(a.dmarc || "").trim().toLowerCase();
  if (dmarc === "pass") return true;
  if (dmarc && dmarc !== "none") return false; // fail / quarantine / reject / temperror / permerror
  if (!PASS(a.dkim)) return false;
  const from = domainOf(p.from);
  const signers = (Array.isArray(a.dkim_domains) ? a.dkim_domains : []).map((d) => String(d || "").trim().toLowerCase()).filter(Boolean);
  return signers.some((d) => aligned(d, from));
}

// The column / unique index is not there yet (main-db fallback, or sql/mail/03 not applied): store without it.
const isMissingDedupe = (err) =>
  !!err && (["PGRST204", "42703", "42P10"].includes(err.code) || /dedupe_key|no unique or exclusion constraint/i.test(String(err.message || "")));
// auth_ok comes with sql/mail/05 (and sql/27 for the main-db fallback)
const isMissingAuthOk = (err) => !!err && /auth_ok/i.test(String(err.message || ""));
// kind_source comes with sql/mail/07_mail_kind_verify.sql
const isMissingVerify = (err) => !!err && /kind_source/i.test(String(err.message || ""));
// details (Test / Offer fields) comes with sql/mail/08_mail_details.sql
export const isMissingDetails = (err) => !!err && /\bdetails\b/i.test(String(err.message || ""));

const strArr = (v, max, len) =>
  (Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && x).slice(0, max).map((x) => x.slice(0, len));


const missingUid = (e) => !!e && /\bics_uid\b/.test(String(e.message || ""));

/**
 * Remove the user's interviews that a calendar mail replaces or calls off, so one meeting never has two rows (or a
 * reminder after it was cancelled). Matched by the invite's UID (aa_interviews.ics_uid, sql/mail/10); rows without one
 * by the start time of the cancelled event, or, for a later version of an invite (SEQUENCE > 0), when the company has
 * exactly one calendar interview ahead. Never throws: the mail itself is already stored.
 */
async function dropReplaced(mailDb, event, ics, company) {
  const ev = parseIcs(ics);
  if (!ev || !event.user_id || (!ev.cancelled && !ev.uid && !ev.sequence)) return 0;
  const rows = (cols) => mailDb.from("aa_interviews").select(cols).eq("user_id", event.user_id)
    .gte("starts_at", new Date().toISOString()).order("id", { ascending: false }).limit(200);
  let { data, error } = await rows("id, mail_event_id, company, starts_at, source, ics_uid");
  if (missingUid(error)) ({ data, error } = await rows("id, mail_event_id, company, starts_at, source"));
  if (error) { console.warn("[autoapply/inbound] aa_interviews lookup failed:", error.message || error); return 0; }
  // only what arrived before this mail: waiting mail is read newest first, and an old invite must not remove the new one
  const old = (data || []).filter((r) => r.source === "ics" && Number(r.mail_event_id) < Number(event.id));
  const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  let hit = ev.uid ? old.filter((r) => r.ics_uid === ev.uid) : [];
  if (!hit.length) {
    const unknown = old.filter((r) => !r.ics_uid || !ev.uid);
    const start = ev.start && ev.start.iso ? Date.parse(ev.start.iso) : NaN;
    if (ev.cancelled) hit = unknown.filter((r) => Date.parse(r.starts_at) === start && (!r.company || !company || same(r.company, company)));
    else if (ev.sequence > 0 && company) {
      hit = unknown.filter((r) => same(r.company, company));
      if (hit.length !== 1) hit = [];
    }
  }
  if (!hit.length) return 0;
  const { error: dErr } = await mailDb.from("aa_interviews").delete().in("id", hit.map((r) => r.id));
  if (dErr) console.warn("[autoapply/inbound] aa_interviews delete failed:", dErr.message || dErr);
  return dErr ? 0 : hit.length;
}

/** Save the interview of one stored mail (an updated invite replaces the earlier one). -> the row or null. */
async function saveInterview(mailDb, event, x, ics) {
  const ev = typeof ics === "string" && ics ? parseIcs(ics) : null;
  const rec = { mail_event_id: event.id, user_id: event.user_id, ...x, ...(ev && ev.uid ? { ics_uid: ev.uid } : {}) };
  const insert = (r) => mailDb.from("aa_interviews").insert(r).select("*").single();
  let { data, error } = await insert(rec);
  if (missingUid(error)) { delete rec.ics_uid; ({ data, error } = await insert(rec)); }
  if (error) {
    console.warn("[autoapply/inbound] aa_interviews insert failed:", error.message || error);
    return null;
  }
  // a spoofed mail must not remove a real interview
  if (ev && event.auth_ok !== false) await dropReplaced(mailDb, event, ics, x.company);
  return data;
}

/**
 * Store one inbound mail. The alias is resolved against the MAIN db (aa_profiles); the mail row goes to the
 * MAIL db (`mailDb`, defaults to `db`) with a category, kind and expires_at (NULL = kept), plus an aa_interviews
 * row for an interview mail. Returns { event, profile, category, kind, interview, duplicate }
 * (profile null for an unknown alias; duplicate true + event null when this mail was already stored, see
 * mailDedupeKey). Forwarding (emailForward.js) and alerts are the caller's job; alerts must skip duplicates.
 */
export async function storeInbound({ db, mailDb = db, payload, reader = null }) {
  const p = payload || {};
  const { local, alias } = parseAlias(p.to);
  if (!local) {
    const e = new Error("missing 'to'");
    e.status = 400;
    e.code = "invalid_input";
    throw e;
  }

  const { data: profile, error: pErr } = await db
    .from("aa_profiles")
    .select("user_id, contact_email, apply_alias, alert_prefs")
    .eq("apply_alias", alias)
    .maybeSingle();
  if (pErr) throw pErr;

  const receivedAt = p.received_at && !Number.isNaN(Date.parse(p.received_at)) ? new Date(p.received_at).toISOString() : new Date().toISOString();
  const authOk = mailAuthOk(p);
  const row = {
    user_id: profile ? profile.user_id : null,
    alias: local.slice(0, 200),
    sender: String(p.from || "unknown").slice(0, 320),
    subject: p.subject == null ? null : String(p.subject).slice(0, 500),
    // Unauthenticated mail never carries codes / links: a spoofed "your code is ..." must not reach a task.
    codes: authOk ? strArr(p.codes, 20, 64) : [],
    links: authOk ? strArr(p.links, 50, 2000) : [],
    is_human: p.is_human === true,
    text_excerpt: p.text_excerpt == null ? null : String(p.text_excerpt).slice(0, 2000),
    raw_ref: p.raw_key == null ? null : String(p.raw_key).slice(0, 500),
    received_at: receivedAt,
    has_attachments: p.has_attachments === true,
  };
  // Not stored: the calendar invite text and meeting links only feed the classifier / interview extractor.
  const ics = typeof p.ics === "string" && p.ics ? p.ics.slice(0, 32_000) : null;
  const meetingLinks = strArr(p.meeting_links, 10, 2000);
  const testLinks = strArr(p.test_links, 10, 2000);
  const fromName = p.from_name == null ? null : String(p.from_name).slice(0, 200);
  // classified on the codes the mail claimed (so a spoofed OTP mail is recognised and labelled low-trust)
  const cls = classifyMail({ ...row, codes: strArr(p.codes, 20, 64), ics, meeting_links: meetingLinks, test_links: testLinks, auth_ok: authOk });
  const lowTrust = cls.low_trust;
  row.dedupe_key = mailDedupeKey(p);
  // classifyMail already validated interview / assessment / offer candidates against corroborating evidence
  const { category } = cls;
  let { kind } = cls;
  // With a mail reader (AI) the keywords decide nothing: a mail worth reading waits for the reader (settleMail), any
  // other gets no interview / test / offer label.
  const mail = { ...row, text: typeof p.text === "string" ? p.text.slice(0, MAX_TEXT) : null, action_links: strArr(p.action_links, 15, 2000), from_name: fromName, ics, meeting_links: meetingLinks, test_links: testLinks };
  const pending = !!reader && !!profile && needsAiLook(mail, cls);
  if (reader && ["interview", "assessment", "offer"].includes(kind)) kind = row.is_human ? "recruiter" : null;
  row.kind_source = pending ? "ai_pending" : reader ? null : cls.kind_source;
  row.category = category;
  row.kind = kind;
  row.from_name = fromName;
  row.company = companyFromMail({ sender: row.sender, from_name: fromName, subject: row.subject });
  row.read_at = null;
  row.auth_ok = authOk;
  // Codes expire after 7 days, received / rejected after 30, unknown-alias mail after 3; retention counts from
  // arrival at Vloombox, so a late retry from the worker is not deleted at once. Everything else keeps
  // expires_at NULL = never deleted.
  row.expires_at = mailExpiresAt({ category, user_id: row.user_id }, new Date());
  // Test / Offer fields (platform, deadline, start link; CTC, joining date, reply-by). Test links only from
  // authenticated mail, like codes and links.
  row.details = extractDetails({ ...row, test_links: authOk ? testLinks : [] }, kind);
  // INSERT ... ON CONFLICT (dedupe_key) DO NOTHING: a retried delivery inserts nothing and returns no row.
  let { data: inserted, error } = await mailDb
    .from("aa_mail_events")
    .upsert(row, { onConflict: "dedupe_key", ignoreDuplicates: true })
    .select("*");
  if (error && error.code === "23514" && pending) {
    console.warn("[autoapply/inbound] ai_pending not allowed yet (apply sql/mail/09)");
    row.kind_source = "rule_weak";
    ({ data: inserted, error } = await mailDb.from("aa_mail_events").upsert(row, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("*"));
  }
  if (error && isMissingAuthOk(error)) {
    console.warn("[autoapply/inbound] auth_ok column missing (apply sql/mail/05), storing without it");
    delete row.auth_ok;
    ({ data: inserted, error } = await mailDb.from("aa_mail_events").upsert(row, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("*"));
  }
  if (error && isMissingVerify(error)) {
    console.warn("[autoapply/inbound] kind_source columns missing (apply sql/mail/07), storing without them");
    delete row.kind_source;
    ({ data: inserted, error } = await mailDb.from("aa_mail_events").upsert(row, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("*"));
  }
  if (error && isMissingDetails(error)) {
    console.warn("[autoapply/inbound] details column missing (apply sql/mail/08), storing without it");
    delete row.details;
    ({ data: inserted, error } = await mailDb.from("aa_mail_events").upsert(row, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("*"));
  }
  if (error && isMissingDedupe(error)) {
    console.warn("[autoapply/inbound] dedupe_key unavailable, storing without it:", error.message || error.code);
    const { dedupe_key: _k, ...plain } = row;
    ({ data: inserted, error } = await mailDb.from("aa_mail_events").insert(plain).select("*"));
  }
  if (error) throw error;
  const event = inserted && inserted[0];
  if (!event) {
    // Already stored by an earlier delivery of the same mail: no interview row, no notify, no push.
    return { event: null, profile: profile || null, category, kind, interview: null, duplicate: true, auth_ok: authOk, low_trust: lowTrust };
  }

  let interview = null;
  if (event.user_id && authOk && ics && isCancelledInvite({ ics })) await dropReplaced(mailDb, event, ics, row.company);
  if (kind === "interview" && event.user_id) {
    const x = extractInterview({ ...row, ics, meeting_links: meetingLinks, received_at: receivedAt });
    if (x) interview = await saveInterview(mailDb, { ...event, auth_ok: authOk }, x, ics);
  }

  // only authenticated mail wakes a worker waiting for a code
  if (profile && authOk) {
    const { error: nErr } = await mailDb.rpc("aa_notify_mail", { p_user: profile.user_id, p_event: event.id });
    if (nErr) console.warn("[autoapply/inbound] aa_notify_mail failed:", nErr.message || nErr);
  }
  return { event, profile: profile || null, category, kind, interview, duplicate: false, auth_ok: authOk, low_trust: lowTrust, pending: pending ? mail : null };
}

/**
 * Read one stored mail with the AI reader and write the final label. Throws when the reader fails: the row stays
 * 'ai_pending' and settlePendingMail reads it again. Returns the updated event, or null when another replica was first.
 * `mail` is the full mail as received; on a retry only the stored row (2,000 characters) is left.
 */
export async function settleMail({ mailDb, event, mail = event, reader }) {
  let { kind: found, url } = checkVerdict(await reader(mail), mail);
  if (found === "interview" && isCancelledInvite(mail)) found = null;      // called off: kept, but not an interview
  const row = { ...event };
  row.kind = found || (event.is_human ? "recruiter" : null);
  row.category = found || event.is_human ? "important" : event.category === "important" ? "other" : event.category;
  row.kind_source = "ai";
  row.expires_at = mailExpiresAt(row, new Date());
  const safeUrl = event.auth_ok === false ? null : url;      // an unauthenticated mail never gets a button
  row.details = found === "action" ? { type: "action", url: safeUrl } : extractDetails({ ...row, text_excerpt: mail.text || row.text_excerpt, test_links: event.auth_ok === false ? [] : mail.test_links }, row.kind);
  if (found === "assessment" && row.details && !row.details.test_url && safeUrl) row.details.test_url = safeUrl;
  const patch = ({ kind, category, kind_source, expires_at, details }) => ({ kind, category, kind_source, expires_at, details });
  const save = (p) => mailDb.from("aa_mail_events").update(p).eq("id", event.id).eq("kind_source", event.kind_source).select("*");
  let { data, error } = await save(patch(row));
  if (error && error.code === "23514") ({ data, error } = await save({ ...patch(row), kind: row.kind === "action" ? "recruiter" : row.kind, kind_source: "rule_confirmed" }));
  if (error) throw error;
  const saved = data && data[0];
  if (!saved) return null;
  if (saved.kind !== "interview") {
    // a mail filed as an interview by the old keyword rules: its interview (and reminder) goes with the label
    const { error: dErr } = await mailDb.from("aa_interviews").delete().eq("mail_event_id", saved.id);
    if (dErr) console.warn("[autoapply/inbound] aa_interviews delete failed:", dErr.message || dErr);
  } else if (saved.user_id) {
    const x = extractInterview({ ...saved, text_excerpt: mail.text || saved.text_excerpt, ics: mail.ics, meeting_links: mail.meeting_links });
    if (x) await saveInterview(mailDb, saved, x, mail.ics);
  }
  return saved;
}

/** Every 5 min: mail the reader could not read on arrival (service down, restart), newest first. */
export async function settlePendingMail({ mailDb, reader, onSettled = async () => {}, now = new Date(), limit = 40 }) {
  const out = { read: 0, labelled: 0, failed: 0 };
  if (!reader) return out;
  const { data, error } = await mailDb.from("aa_mail_events").select("*").eq("kind_source", "ai_pending")
    .lt("received_at", new Date(now.getTime() - 3 * 60_000).toISOString())
    .order("id", { ascending: false }).limit(limit);
  if (error) throw error;
  for (const event of data || []) {
    try {
      const saved = await settleMail({ mailDb, event, reader });
      if (!saved) continue;
      out.read++;
      if (INSTANT_KINDS.includes(saved.kind)) out.labelled++;
      await onSettled(saved);
    } catch (e) {
      console.warn("[autoapply/inbox] mail reader:", (e && e.message) || String(e));
      if (++out.failed >= 3) break;                 // the service is down: the next run tries again
    }
  }
  return out;
}
