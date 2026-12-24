/**
 * Scheduled mail jobs (run from server.js crons on Railway):
 *   cleanupExpiredMail  daily: delete expired code (7 d) / received / rejected (30 d) rows, and every row of an
 *                       unknown alias (user_id NULL, 3 d), from the mail db in batches (this daily activity also
 *                       keeps the free Supabase project from pausing). A user's rows with expires_at NULL
 *                       (important, other) are never deleted.
 *   sendDailyAlerts     daily ~7 PM IST: ONE short email per user with unalerted interview / assessment / offer /
 *                       rejection / other important mail
 *   backfillMail        one-off (scripts/aa-mail-backfill.mjs): re-classify old rows, set kind / company /
 *                       expires_at, extract interviews
 */
import { classifyMail, companyFromMail, mailExpiresAt, NOTIFY_CATEGORIES, RETENTION_DAYS } from "./classify.js";
import { extractInterview } from "./interview.js";
import { extractDetails } from "./mailDetails.js";

/** The only categories the cleanup may delete (belt and braces next to expires_at NULL). */
export const EXPIRING_CATEGORIES = Object.keys(RETENTION_DAYS).filter((c) => RETENTION_DAYS[c] != null);
export const ALERT_MAX_SENDS = 100;
export const ALERT_LOOKBACK_MS = 24 * 3600 * 1000;

export async function cleanupExpiredMail({ mailDb, now = new Date(), batchSize = 500, maxBatches = 200 } = {}) {
  let deleted = 0;
  // pass 1: the user's expiring categories; pass 2: unknown-alias mail (user_id NULL), any category
  const passes = [(q) => q.in("category", EXPIRING_CATEGORIES), (q) => q.is("user_id", null)];
  for (const scope of passes) {
    for (let i = 0; i < maxBatches; i++) {
      const { data, error } = await scope(mailDb.from("aa_mail_events").select("id"))
        .lt("expires_at", now.toISOString())
        .order("expires_at", { ascending: true })
        .limit(batchSize);
      if (error) throw error;
      const ids = (data || []).map((r) => r.id);
      if (!ids.length) break;
      const { error: dErr } = await mailDb.from("aa_mail_events").delete().in("id", ids);
      if (dErr) throw dErr;
      deleted += ids.length;
      if (ids.length < batchSize) break;
    }
  }
  // sql/mail/06: 'other' mail after 90 days (the mail project has no pg_cron); a missing function is not an error
  const { data: other, error: oErr } = await mailDb.rpc("aa_mail_retention_more");
  if (oErr) console.warn(`[autoapply] aa_mail_retention_more skipped: ${oErr.message || oErr}`);
  else deleted += Number(other) || 0;
  return { deleted };
}

function companyFromSender(ev) {
  return ev.company || companyFromMail({ sender: ev.sender, from_name: ev.from_name, subject: ev.subject });
}

const KIND_WORDS = { interview: ["interview", "interviews"], assessment: ["assessment", "assessments"], offer: ["offer", "offers"], action: ["request", "requests"], rejection: ["application update", "application updates"] };

function kindOf(ev) {
  if (ev.kind && KIND_WORDS[ev.kind]) return ev.kind;
  return ev.category === "rejected" ? "rejection" : "message";     // never guessed from words in the mail
}

/** Short human summary, e.g. { n: 3, example: '1 assessment from Ibm' }. Never includes the mail body. */
export function describeAlert(events) {
  const groups = new Map();
  for (const ev of events) {
    const key = kindOf(ev);
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const [kindKey, kindCount] = [...groups.entries()].sort((a, b) => b[1] - a[1])[0];
  const words = KIND_WORDS[kindKey] || ["message", "messages"];
  const first = events.find((e) => kindOf(e) === kindKey) || events[0];
  const comp = companyFromSender(first);
  return { n: events.length, example: `${kindCount} ${kindCount === 1 ? words[0] : words[1]}${comp ? ` from ${comp}` : ""}` };
}

export function buildAlertEmail({ events, baseUrl }) {
  const { n, example } = describeAlert(events);
  const link = `${String(baseUrl || "https://www.vloombox.in").replace(/\/+$/, "")}/autoapply/inbox`;
  const noun = n === 1 ? "message" : "messages";
  const subject = `You have ${n} new ${noun} in Vloombox`;
  const safe = example.replace(/[<>&"]/g, "");
  return {
    subject,
    text: `You have ${n} new ${noun} in Vloombox (e.g. ${example}).\nOpen: ${link}`,
    html: `<p>You have <strong>${n}</strong> new ${noun} in Vloombox (e.g. ${safe}).</p><p><a href="${link}">Open your Vloombox inbox</a></p>`,
    tag: "autoapply-alert",
  };
}

const INSTANT = {
  interview: ["Interview invite", "invited you to an interview"],
  assessment: ["Test to complete", "sent you a test"],
  offer: ["Job offer", "sent you an offer"],
};

/** The email for one confirmed interview / test / offer. Never carries the mail's own text or links. */
export function buildInstantEmail({ event, baseUrl }) {
  const [title, did] = INSTANT[event.kind];
  const company = String(companyFromSender(event) || "A company").replace(/[<>&"\r\n]/g, "").slice(0, 80);
  const link = `${String(baseUrl || "https://www.vloombox.in").replace(/\/+$/, "")}/autoapply/inbox?mail=${event.id}`;
  return {
    subject: `${title}: ${company}`,
    text: `${company} ${did}.\nOpen the mail: ${link}`,
    html: `<p><strong>${company}</strong> ${did}.</p><p><a href="${link}">Open the mail</a></p>`,
    tag: "autoapply-instant",
  };
}

/**
 * Email the user about one confirmed interview / test / offer now. The row is claimed (alerted_at) first, so neither
 * another replica nor the daily summary repeats it; a failed send hands it back to the daily summary.
 */
export async function sendInstantEmail({ db, mailDb, resend, event, getAuthEmail = async () => null, baseUrl = process.env.APP_BASE_URL, now = new Date() }) {
  if (!INSTANT[event.kind] || !event.user_id) return { sent: false, skipped: "kind" };
  const { data: prof } = await db.from("aa_profiles").select("contact_email, alert_prefs").eq("user_id", event.user_id).maybeSingle();
  if (((prof && prof.alert_prefs) || {}).email === false) return { sent: false, skipped: "opted_out" };
  const to = (prof && prof.contact_email) || (await getAuthEmail(event.user_id));
  if (!to) return { sent: false, skipped: "no_address" };
  const stamp = now.toISOString();
  const { data: mine, error } = await mailDb.from("aa_mail_events").update({ alerted_at: stamp }).eq("id", event.id).is("alerted_at", null).select("id");
  if (error) throw error;
  if (!mine || !mine.length) return { sent: false, skipped: "already_sent" };
  let r = null;
  try {
    r = await resend.sendEmail({ to, ...buildInstantEmail({ event, baseUrl }) });
  } catch (e) {
    console.error("[autoapply/instant]", (e && e.message) || String(e));
  }
  if (r && r.id) return { sent: true };
  await mailDb.from("aa_mail_events").update({ alerted_at: null }).eq("id", event.id).eq("alerted_at", stamp);
  return { sent: false, skipped: r && r.skipped ? "disabled" : "failed" };
}

/**
 * @param {{db: object, mailDb: object, resend: {sendEmail: Function}, getAuthEmail?: (uid: string) => Promise<string|null>,
 *          baseUrl?: string, now?: Date, maxSends?: number}} deps
 */
export async function sendDailyAlerts({ db, mailDb, resend, getAuthEmail = async () => null, baseUrl = process.env.APP_BASE_URL, now = new Date(), maxSends = ALERT_MAX_SENDS }) {
  const since = new Date(now.getTime() - ALERT_LOOKBACK_MS).toISOString();
  const { data: rows, error } = await mailDb
    .from("aa_mail_events")
    .select("id, user_id, sender, from_name, company, subject, text_excerpt, received_at, category, kind")
    .in("category", NOTIFY_CATEGORIES)
    .is("alerted_at", null)
    .gte("received_at", since)
    .order("received_at", { ascending: true })
    .limit(2000);
  if (error) throw error;

  const byUser = new Map();
  for (const r of rows || []) {
    if (!r.user_id) continue;
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, []);
    byUser.get(r.user_id).push(r);
  }

  // Every API replica runs this cron: each user's rows are CLAIMED (alerted_at = this run's stamp, only where
  // still NULL, RETURNING id) before the email goes out, so a second replica finds nothing left to send. A failed
  // or skipped send hands the claimed rows back (alerted_at -> NULL, only rows carrying this run's stamp).
  const stamp = now.toISOString();
  const stats = { users: byUser.size, sent: 0, skipped: 0, failed: 0, deferred: 0, claimed_elsewhere: 0 };
  for (const [uid, events] of byUser) {
    if (stats.sent >= maxSends) { stats.deferred++; continue; }   // leftovers go to the next run
    const { data: claimedRows, error: cErr } = await mailDb
      .from("aa_mail_events")
      .update({ alerted_at: stamp })
      .in("id", events.map((e) => e.id))
      .is("alerted_at", null)
      .select("id");
    if (cErr) { console.error("[autoapply/alerts] claim failed:", cErr.message || cErr); stats.failed++; continue; }
    const mine = new Set((claimedRows || []).map((r) => r.id));
    const claimed = events.filter((e) => mine.has(e.id));
    if (!claimed.length) { stats.claimed_elsewhere++; continue; }
    const giveBack = () => mailDb.from("aa_mail_events").update({ alerted_at: null }).in("id", [...mine]).eq("alerted_at", stamp);

    const { data: prof } = await db.from("aa_profiles").select("contact_email, alert_prefs").eq("user_id", uid).maybeSingle();
    const prefs = (prof && prof.alert_prefs) || {};
    if (prefs.email === false) { stats.skipped++; continue; }     // stays alerted: the user opted out
    const to = (prof && prof.contact_email) || (await getAuthEmail(uid));
    if (!to) { stats.skipped++; continue; }
    try {
      const r = await resend.sendEmail({ to, ...buildAlertEmail({ events: [...claimed].reverse(), baseUrl }) });
      if (r && r.id) stats.sent++;
      else if (r && r.skipped) { await giveBack(); stats.skipped++; }   // Resend not configured: leave unalerted
      else { await giveBack(); stats.failed++; }
    } catch (e) {
      console.error("[autoapply/alerts]", (e && e.message) || String(e));
      await giveBack();
      stats.failed++;
    }
  }
  return stats;
}

/**
 * One-off backfill for rows stored before categories rejected / kind / company and NULL expiry existed.
 * Re-classifies each row (a row the Python bot already consumed keeps working: category is only a tie-breaker),
 * sets expires_at from received_at (NULL = kept), and creates aa_interviews rows for interview mail.
 * Idempotent: rows are walked by id; an interview row is only inserted once per mail (unique mail_event_id).
 */
export async function backfillMail({ mailDb, batchSize = 500, maxBatches = 1000, afterId = 0, log = () => {} } = {}) {
  const stats = { scanned: 0, updated: 0, interviews: 0, rejected: 0, received: 0 };
  let cursor = afterId;
  for (let i = 0; i < maxBatches; i++) {
    const { data, error } = await mailDb
      .from("aa_mail_events")
      .select("id, user_id, sender, from_name, subject, codes, links, is_human, text_excerpt, received_at, category, kind, company, expires_at")
      .gt("id", cursor)
      .order("id", { ascending: true })
      .limit(batchSize);
    if (error) throw error;
    const rows = data || [];
    if (!rows.length) break;
    for (const r of rows) {
      stats.scanned++;
      cursor = r.id;
      // A row with `kind` set was classified on arrival by the current classifier, which also saw the calendar
      // invite and meeting links (never stored). Re-classifying it here without them could turn a kept interview
      // invite into an expiring 'received' / 'rejected' row (the cleanup would then delete it and, by cascade,
      // its aa_interviews row), so its category and kind are kept as stored.
      const trusted = r.kind != null && Object.hasOwn(RETENTION_DAYS, r.category);
      const { category, kind } = trusted ? { category: r.category, kind: r.kind } : classifyMail(r);
      const company = r.company || companyFromMail({ sender: r.sender, from_name: r.from_name, subject: r.subject });
      const expires_at = mailExpiresAt({ category, user_id: r.user_id }, r.received_at || new Date());
      if (category === "rejected") stats.rejected++;
      if (category === "received") stats.received++;
      // compare instants, not strings: Postgres returns '+00:00' where toISOString() writes 'Z'
      const sameExpiry =
        expires_at == null || r.expires_at == null ? (expires_at ?? null) === (r.expires_at ?? null) : Date.parse(expires_at) === Date.parse(r.expires_at);
      if (category !== r.category || kind !== (r.kind ?? null) || company !== (r.company ?? null) || !sameExpiry) {
        const { error: uErr } = await mailDb.from("aa_mail_events").update({ category, kind, company, expires_at }).eq("id", r.id);
        if (uErr) throw uErr;
        stats.updated++;
      }
      if (kind === "interview" && r.user_id) {
        const { data: have, error: hErr } = await mailDb.from("aa_interviews").select("id").eq("mail_event_id", r.id).maybeSingle();
        if (hErr) throw hErr;
        if (!have) {
          const x = extractInterview({ ...r, company });
          if (x) {
            const { error: iErr } = await mailDb.from("aa_interviews").insert({ mail_event_id: r.id, user_id: r.user_id, ...x });
            if (iErr) throw iErr;
            stats.interviews++;
          }
        }
      }
    }
    log({ ...stats, last_id: cursor });
    if (rows.length < batchSize) break;
  }
  return stats;
}

/**
 * Re-run the tagging rules (candidate, evidence, strict evidence: classify.js) on stored mail and print the diff.
 *   pass 1  mail tagged interview / assessment / offer: confirm, re-tag or downgrade (as before)
 *   pass 2  (promote) kept mail (important / other) with no tab kind that now has strict evidence: tagged
 *           interview / assessment / offer. Never moves a mail into an expiring category.
 * Dry run by default: nothing is written, the returned `changes` is the diff. With apply:true the row is updated
 * (category, kind, kind_source, expires_at, details), an aa_interviews row is removed when the mail is no longer an
 * interview and created when a confirmed interview has none. Test / Offer details (mailDetails.js) are written for
 * every assessment / offer row (needs sql/mail/08; skipped with a warning until it exists).
 * The calendar invite and meeting links are not stored, so an interview that arrived with an attachment, or whose
 * interview row came from a calendar invite or carries a meeting link, is left as it is (kept_unverifiable).
 */
export async function reverifyMail({ mailDb, apply = false, promote = true, afterId = 0, limit = Infinity, batchSize = 500, log = () => {} } = {}) {
  const stats = { scanned: 0, confirmed: 0, changed: 0, promoted: 0, kept_unverifiable: 0, interviews_removed: 0, interviews_created: 0, details: 0 };
  const changes = [];
  let detailsOk = true;
  const FIELDS = "id, user_id, sender, from_name, subject, codes, links, is_human, text_excerpt, received_at, category, kind, company, expires_at, has_attachments, auth_ok";

  const writeDetails = async (r, kind) => {
    const company = r.company || companyFromMail({ sender: r.sender, from_name: r.from_name, subject: r.subject });
    const details = extractDetails({ ...r, company }, kind);
    if (!details) return;
    stats.details++;
    if (!apply || !detailsOk) return;
    const { error } = await mailDb.from("aa_mail_events").update({ details }).eq("id", r.id);
    if (error && /\bdetails\b/i.test(String(error.message || ""))) { detailsOk = false; console.warn("[reverify] details column missing (apply sql/mail/08): details skipped"); }
    else if (error) throw error;
  };
  const ensureInterview = async (r) => {
    const { data: have, error } = await mailDb.from("aa_interviews").select("id").eq("mail_event_id", r.id).maybeSingle();
    if (error) throw error;
    if (have || !r.user_id) return;
    const company = r.company || companyFromMail({ sender: r.sender, from_name: r.from_name, subject: r.subject });
    const x = extractInterview({ ...r, company });
    if (!x) return;
    stats.interviews_created++;
    if (!apply) return;
    const { error: iErr } = await mailDb.from("aa_interviews").insert({ mail_event_id: r.id, user_id: r.user_id, ...x });
    if (iErr) throw iErr;
  };

  const passes = [(q) => q.in("kind", ["interview", "assessment", "offer"])];
  if (promote) passes.push((q) => q.in("category", ["important", "other"]).not("user_id", "is", null));
  for (let p = 0; p < passes.length; p++) {
    let cursor = afterId;
    while (stats.scanned < limit) {
      const { data, error } = await passes[p](mailDb.from("aa_mail_events").select(FIELDS))
        .gt("id", cursor)
        .order("id", { ascending: true })
        .limit(batchSize);
      if (error) throw error;
      const rows = data || [];
      if (!rows.length) break;
      const ivIds = rows.filter((r) => r.kind === "interview").map((r) => r.id);
      const ivByMail = new Map();
      if (ivIds.length) {
        const { data: ivs, error: iErr } = await mailDb.from("aa_interviews").select("mail_event_id, source, meeting_url").in("mail_event_id", ivIds);
        if (iErr) throw iErr;
        for (const iv of ivs || []) ivByMail.set(iv.mail_event_id, iv);
      }
      for (const r of rows) {
        if (stats.scanned >= limit) break;
        cursor = r.id;
        if (p === 1 && VERIFY_KINDS_SET.has(r.kind)) continue;   // pass 1 already handled it
        stats.scanned++;
        const next = classifyMail({ ...r, auth_ok: r.auth_ok !== false });
        if (p === 1) {
          if (!VERIFY_KINDS_SET.has(next.kind)) continue;          // promote only into a tab, never elsewhere
          stats.promoted++;
          stats.changed++;
          changes.push({ id: r.id, subject: String(r.subject || "").slice(0, 80), from: `${r.category}/${r.kind ?? "-"}`, to: `important/${next.kind}` });
          if (apply) {
            const { error: uErr } = await mailDb.from("aa_mail_events").update({ category: "important", kind: next.kind, kind_source: next.kind_source, expires_at: null }).eq("id", r.id);
            if (uErr) throw uErr;
          }
          if (next.kind === "interview") await ensureInterview(r);
          else await writeDetails(r, next.kind);
          continue;
        }
        const iv = ivByMail.get(r.id);
        const unverifiable = r.kind === "interview" && next.kind_source !== "rule_confirmed" && (r.has_attachments || (iv && (iv.source === "ics" || !!iv.meeting_url)));
        if (unverifiable) { stats.kept_unverifiable++; continue; }
        if (next.kind === r.kind && next.category === r.category) {
          stats.confirmed++;
          if (apply) await mailDb.from("aa_mail_events").update({ kind_source: next.kind_source }).eq("id", r.id);
          if (next.kind === "interview") await ensureInterview(r);
          else await writeDetails(r, next.kind);
          continue;
        }
        stats.changed++;
        changes.push({ id: r.id, subject: String(r.subject || "").slice(0, 80), from: `${r.category}/${r.kind}`, to: `${next.category}/${next.kind ?? "-"}` });
        if (next.kind === "assessment" || next.kind === "offer") await writeDetails(r, next.kind);
        if (!apply) continue;
        const expires_at = mailExpiresAt({ category: next.category, user_id: r.user_id }, r.received_at || new Date());
        const { error: uErr } = await mailDb.from("aa_mail_events").update({ category: next.category, kind: next.kind, kind_source: next.kind_source, expires_at }).eq("id", r.id);
        if (uErr) throw uErr;
        if (r.kind === "interview" && next.kind !== "interview") {
          const { error: dErr } = await mailDb.from("aa_interviews").delete().eq("mail_event_id", r.id);
          if (dErr) throw dErr;
          stats.interviews_removed++;
        }
        if (next.kind === "interview") await ensureInterview(r);
      }
      log({ pass: p + 1, ...stats, last_id: cursor });
      if (rows.length < batchSize) break;
    }
  }
  return { stats, changes };
}
const VERIFY_KINDS_SET = new Set(["interview", "assessment", "offer"]);
