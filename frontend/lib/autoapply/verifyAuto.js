/**
 * Cron: settle "did this application go through?" (verify_submission) items WITHOUT asking the user.
 *
 * A verify item exists when the worker's lease expired while a task was 'submitting' (sql/27b), so we do not know
 * whether the site took the application. Users are never asked; instead:
 *   - a confirmation / rejection / recruiter mail from that company reached the user's apply alias after the
 *     attempt -> it went through: confirmSubmitted (task 'applied', one credit captured, the normal path). A mail
 *     that belongs to another job the user applied to at the same company is not counted (mailConfirmsTask);
 *   - no such mail within GRACE_HOURS -> treated as not submitted and NOT retried (a retry could send a duplicate
 *     application) and NOT charged: task 'skipped' (reason_code 'unverified_submission').
 * The item is resolved either way ('done_by_user' / 'expired', the values sql/20 allows).
 */
import { confirmSubmitted, isVerifyItem } from "./verify.js";

export const GRACE_HOURS = 48;
const MAIL_CATEGORIES = ["received", "rejected", "important"];
const LOOKBACK_MS = 6 * 3600 * 1000; // the submit happened before the lease expired and the item was created

const STOP = new Set(["inc", "ltd", "llc", "pvt", "private", "limited", "technologies", "technology", "tech", "labs", "software", "solutions", "india", "the", "and", "co", "corp", "corporation", "group", "job", "board", "careers", "systems", "services", "global", "international", "digital"]);
// a mail sent through one of these says nothing about the company by its address
const ATS_HOST_RE = /(?:^|\.)(?:greenhouse(?:-mail)?\.io|lever\.co|ashbyhq\.com|myworkday(?:jobs|site)?\.com|workday\.com|smartrecruiters\.com|workable(?:mail)?\.com|icims\.com|taleo\.net|successfactors\.(?:com|eu)|oraclecloud\.com|jobvite\.com|eightfold\.ai|phenompeople\.com|bamboohr\.com|recruitee\.com|teamtailor(?:-mail)?\.com|zohorecruit\.(?:com|in)|google\.com|gmail\.com|outlook\.com)$/i;
const RECEIPT_MARGIN_MS = 24 * 3600 * 1000;      // a receipt normally follows its application within a day
const RIVAL_WINDOW_MS = 90 * 86400 * 1000;

const words = (s) => String(s || "").normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Distinctive lowercase tokens of a company name ("Rubrik Job Board" -> ["rubrik"]). */
export function companyTokens(company) {
  return words(company).filter((t) => t.length >= 3 && !STOP.has(t));
}

/** Pure: does a mail row look like it came from / is about this company? */
export function mailMatchesCompany(mail, company) {
  const toks = companyTokens(company);
  if (!toks.length || !mail) return false;
  // whole words only ("Arc" is not in "search"); a glued domain counts as the full name (acmerobotics.com)
  const joined = toks.join("");
  const sender = String(mail.sender || "").replace(/@([\w.-]+)/g, (all, host) => (ATS_HOST_RE.test(host) ? " " : all));
  const from = new Set([...words(mail.company), ...words(sender)]);
  if (from.has(joined) || toks.some((t) => from.has(t))) return true;
  const subject = new Set(words(mail.subject));
  return subject.has(joined) || toks.every((t) => subject.has(t));
}

/** Pure: the two names mean one company ("Rubrik" / "Rubrik Job Board"). */
const sameCompany = (a, b) => {
  const x = companyTokens(a), y = new Set(companyTokens(b));
  return x.length > 0 && x.length === y.size && x.every((t) => y.has(t));
};

/**
 * Pure: do these mails of the company prove THIS task went through? `rivals` = the user's other applied tasks at the
 * same company {title, submitted_at}. A subject naming a job title belongs to that job. Mails that name none are
 * shared: every rival that could have caused one takes one, and only a mail left over counts for this task.
 * -> the mail that proves it, or null.
 */
export function mailConfirmsTask(mails, task, rivals = [], sinceMs = 0) {
  const norm = (s) => ` ${words(s).join(" ")} `;
  const mine = norm(task.title).trim();
  const open = [];
  for (const m of mails) {
    const subject = norm(m.subject);
    const named = [mine, ...rivals.map((r) => norm(r.title).trim())].filter((t) => t && subject.includes(` ${t} `)).sort((a, b) => b.length - a.length)[0];
    if (named === undefined) open.push(m);
    else if (named === mine && !rivals.some((r) => norm(r.title).trim() === mine)) return m;
    else if (named === mine) open.push(m);
  }
  // no upper bound: a task confirmed by an earlier run has the time of that run as submitted_at
  const competing = (m) => rivals.filter((r) => {
    const at = Date.parse(r.submitted_at || "");
    return m.category !== "received" || !Number.isFinite(at) || at >= sinceMs - RECEIPT_MARGIN_MS;
  }).length;
  const left = open.filter((m) => open.length > competing(m));
  return left[0] || null;
}

export async function autoResolveVerify({ db, mailDb = db, now = new Date(), limit = 500 }) {
  const { data: rows, error } = await db
    .from("aa_needs_you")
    .select("id, user_id, kind, payload, task_id, created_at")
    .is("resolved_at", null)
    .neq("kind", "profile")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  const items = (rows || []).filter((i) => isVerifyItem(i) && i.task_id && i.user_id);
  const out = { checked: items.length, confirmed: 0, skipped: 0, waiting: 0 };
  if (!items.length) return out;

  const { data: tasks, error: tErr } = await db.from("aa_tasks").select("id, user_id, company, title, status").in("id", [...new Set(items.map((i) => i.task_id))]);
  if (tErr) throw tErr;
  const byId = new Map((tasks || []).map((t) => [t.id, t]));

  const resolve = async (item, resolution) => {
    const { error: rErr } = await db.from("aa_needs_you").update({ resolved_at: now.toISOString(), resolution }).eq("id", item.id).is("resolved_at", null);
    if (rErr) throw rErr;
  };

  const used = new Set();                       // one mail proves one application
  const rivalsOf = async (task) => {
    const { data, error: rErr } = await db.from("aa_tasks").select("id, company, title, submitted_at")
      .eq("user_id", task.user_id).eq("status", "applied").ilike("company", `%${companyTokens(task.company)[0]}%`)
      .gte("submitted_at", new Date(now.getTime() - RIVAL_WINDOW_MS).toISOString()).limit(500);
    if (rErr) throw rErr;
    return (data || []).filter((r) => r.id !== task.id && sameCompany(r.company, task.company));
  };

  for (const item of items) {
    try {
      const task = byId.get(item.task_id);
      if (!task || task.user_id !== item.user_id) continue;
      if (task.status !== "needs_you") {
        await resolve(item, "expired"); // already settled elsewhere
        continue;
      }
      const since = new Date(new Date(item.created_at).getTime() - LOOKBACK_MS).toISOString();
      const { data: mails, error: mErr } = await mailDb
        .from("aa_mail_events")
        .select("id, company, sender, subject, category")
        .eq("user_id", item.user_id)
        .in("category", MAIL_CATEGORIES)
        .gte("received_at", since)
        .limit(200);
      if (mErr) throw mErr;
      const about = (mails || []).filter((m) => !used.has(m.id) && mailMatchesCompany(m, task.company));
      const proof = about.length ? mailConfirmsTask(about, task, await rivalsOf(task), Date.parse(since)) : null;
      if (proof) {
        const r = await confirmSubmitted({ db, taskId: task.id, userId: item.user_id, now });
        if (r && r.ok) {
          if (proof.id !== undefined) used.add(proof.id);
          await resolve(item, "done_by_user");
          out.confirmed++;
        }
        continue;
      }
      if (now.getTime() - new Date(item.created_at).getTime() < GRACE_HOURS * 3600 * 1000) {
        out.waiting++;
        continue;
      }
      const { error: uErr } = await db
        .from("aa_tasks")
        .update({ status: "skipped", reason_code: "unverified_submission", claimed_by: null, claimed_at: null, lease_until: null })
        .eq("id", task.id)
        .eq("user_id", item.user_id)
        .eq("status", "needs_you");
      if (uErr) throw uErr;
      await resolve(item, "expired");
      out.skipped++;
    } catch (e) {
      console.error("[autoapply/verify-auto]", item.id, (e && e.message) || String(e));
    }
  }
  return out;
}
