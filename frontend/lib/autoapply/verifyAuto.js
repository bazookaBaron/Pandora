/**
 * Cron: settle "did this application go through?" (verify_submission) items WITHOUT asking the user.
 *
 * A verify item exists when the worker's lease expired while a task was 'submitting' (sql/27b), so we do not know
 * whether the site took the application. Users are never asked; instead:
 *   - a confirmation / rejection / recruiter mail from that company reached the user's apply alias after the
 *     attempt -> it went through: confirmSubmitted (task 'applied', one credit captured, the normal path);
 *   - no such mail within GRACE_HOURS -> treated as not submitted and NOT retried (a retry could send a duplicate
 *     application) and NOT charged: task 'skipped' (reason_code 'unverified_submission').
 * The item is resolved either way ('done_by_user' / 'expired', the values sql/20 allows).
 */
import { confirmSubmitted, isVerifyItem } from "./verify.js";

export const GRACE_HOURS = 48;
const MAIL_CATEGORIES = ["received", "rejected", "important"];
const LOOKBACK_MS = 6 * 3600 * 1000; // the submit happened before the lease expired and the item was created

const STOP = new Set(["inc", "ltd", "llc", "pvt", "private", "limited", "technologies", "technology", "tech", "labs", "software", "solutions", "india", "the", "and", "co", "corp", "corporation", "group", "job", "board", "careers", "systems"]);

/** Distinctive lowercase tokens of a company name ("Rubrik Job Board" -> ["rubrik"]). */
export function companyTokens(company) {
  return String(company || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

/** Pure: does a mail row look like it came from / is about this company? */
export function mailMatchesCompany(mail, company) {
  const toks = companyTokens(company);
  if (!toks.length || !mail) return false;
  const hay = [mail.company, mail.sender, mail.subject].filter(Boolean).join(" ").toLowerCase();
  return toks.some((t) => hay.includes(t));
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

  const { data: tasks, error: tErr } = await db.from("aa_tasks").select("id, user_id, company, status").in("id", [...new Set(items.map((i) => i.task_id))]);
  if (tErr) throw tErr;
  const byId = new Map((tasks || []).map((t) => [t.id, t]));

  const resolve = async (item, resolution) => {
    const { error: rErr } = await db.from("aa_needs_you").update({ resolved_at: now.toISOString(), resolution }).eq("id", item.id).is("resolved_at", null);
    if (rErr) throw rErr;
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
        .select("company, sender, subject, category")
        .eq("user_id", item.user_id)
        .in("category", MAIL_CATEGORIES)
        .gte("received_at", since)
        .limit(200);
      if (mErr) throw mErr;
      if ((mails || []).some((m) => mailMatchesCompany(m, task.company))) {
        const r = await confirmSubmitted({ db, taskId: task.id, userId: item.user_id, now });
        if (r && r.ok) {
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
