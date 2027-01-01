// Made-up Auto Apply batches for the sample server: /api/__dev?runs=running|paused|finished|failed|broke|asks|old (see dev.mjs).
import { randomUUID } from "node:crypto";

const MIN = 60_000, DAY = 86_400_000, RATE = 3000;
const J = ["Senior Accountant|Kestrel Logistics|workday", "Accounts Payable Executive|Tamarind Foods|greenhouse", "Cost Accountant|Ironwood Cement|successfactors", "GST Executive|Bluepeak Retail|smartrecruiters", "Finance Executive|Lantern Hotels|workday", "Junior Auditor|Moss and Mehta|lever", "Billing Executive|Riverbend Clinics|smartrecruiters", "Accounts Officer|Saffron Trust|workday", "Finance Analyst|Coral Freight|greenhouse", "Payroll Executive|Oakline Staffing|ashby", "Accounts Executive|Pebble Homes|workday", "Treasury Associate|Banyan Capital|workday", "Tax Associate|Finch and Rao|lever", "Receivables Analyst|Delta Paints|successfactors", "Accounts Assistant|Juniper Books|ashby", "Finance Associate|Harvest Dairy|smartrecruiters"].map((x) => x.split("|"));
const WHY = ["unanswered_required", "captcha", "closed", "already_applied_on_site", "sso", "code_sent_to_user"];

/** `plan`: statuses in order. Returns the rows of one batch; ids are the same after every restart. */
function batch(n, user, startedAgo, status, plan, more = {}) {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, start = Date.now() - startedAgo, at = (m) => new Date(start + m * MIN).toISOString();
  let not = n;
  const aa_tasks = plan.map((st, i) => {
    const [title, company, ats] = J[(i + n * 5) % J.length], end = at(6 + i * 6), live = ["claimed", "running", "waiting_code", "submitting"].includes(st);
    return {
      id: `00000000-0000-4000-9000-${String(n * 1000 + i).padStart(12, "0")}`, user_id: user, batch_id: id, title, company, ats, status: st, score: 90 - i, apply_url: `https://jobs.example.test/${ats}/${n}${i}`, updated_at: live ? new Date(Date.now() - (i % 4) * 20_000).toISOString() : end,
      reason_code: ["failed", "skipped"].includes(st) ? WHY[not++ % WHY.length] : st === "cancelled" ? "batch_cancelled" : null, submitted_at: st === "applied" ? end : null, confirmation_text: st === "applied" ? "Thank you. Your application was received." : null, proof_path: st === "applied" ? "sample.png" : null, not_charged: ["failed", "skipped"].includes(st),
      lease_until: live ? new Date(Date.now() + DAY).toISOString() : null, not_before: null,
    };
  });
  const used = plan.filter((s) => s === "applied").length, busy = aa_tasks.filter((t) => t.lease_until).length;
  const total = more.credits_total ?? plan.length;
  const ledger = [[0, -(used + busy), used + busy, "hold"], [5, 0, -used, "capture"]].filter((l) => l[1] || l[2]).map(([m, d, h, kind]) => ({ id: randomUUID(), user_id: user, kind, delta_paise: d * RATE, held_delta_paise: h * RATE, batch_id: id, created_at: at(m) }));
  const open = !["completed", "finished_partial", "expired", "cancelled", "refunded"].includes(status);
  return {
    aa_batches: [{ id, user_id: user, status, pack_kind: "product", pack_size: total, credits_total: total, credits_used: used, rate_paise: RATE, rate_service_paise: RATE, cart_request: null, window_days: 30, purchased_at: at(0), created_at: at(0), closed_at: open ? null : at(10 + plan.length * 6), closed_reason: null, ...more }],
    aa_tasks, aa_wallet_ledger: ledger,
    aa_mail_events: aa_tasks.filter((t, i) => t.status === "applied" && i % 2 === 0).map((t) => ({ id: n * 1000 + Number(t.id.slice(-3)), user_id: user, category: "received", subject: `Thank you for applying to ${t.company}`, sender: `no-reply@${t.company.toLowerCase().replace(/\W+/g, "")}.example`, from_name: t.company, company: t.company, received_at: new Date(Date.parse(t.submitted_at) + MIN).toISOString(), read_at: null, body_text: "We received your application.", created_at: t.submitted_at })),
  };
}
const times = (n, s) => Array(n).fill(s);

export function autoApplyRows(kind, user) {
  const old = [
    batch(1, user, 9 * DAY, "completed", [...times(3, "applied"), "failed", ...times(2, "applied")], { credits_total: 5 }),
    batch(2, user, 3 * DAY, "finished_partial", [...times(6, "applied"), "skipped", ...times(9, "applied"), "failed", ...times(3, "applied")], { credits_total: 25, closed_reason: "no_new_matches_48h" }),
  ];
  const run = [...times(4, "applied"), "failed", ...times(3, "applied"), "waiting_code", "running", "claimed", ...times(5, "queued")];
  const now = {
    running: [batch(3, user, 52 * MIN, "running", run, { credits_total: 20 })],
    paused: [batch(3, user, 52 * MIN, "paused", run.map((s) => (["waiting_code", "running", "claimed"].includes(s) ? "queued" : s)))],
    broke: [batch(3, user, 52 * MIN, "waiting_funds", [...times(4, "applied"), ...times(6, "queued")])],
    asks: [batch(3, user, 52 * MIN, "waiting_profile", [], { credits_total: 10, waiting_detail: { missing: ["resume"] } })],
    failed: [batch(3, user, 5 * 60 * MIN, "completed", times(6, "failed"), { closed_reason: "cart_done", cart_request: "0".repeat(32) })],
    finished: [batch(3, user, 5 * 60 * MIN, "completed", [...times(4, "applied"), "failed", ...times(5, "applied"), "skipped", "applied"], { closed_reason: "cart_done", cart_request: "0".repeat(32) })],
    old: [],
  }[kind];
  if (!now) return {};
  const out = {};
  for (const b of [...old, ...now]) for (const [k, rows] of Object.entries(b)) (out[k] ||= []).push(...rows);
  out.aa_wallet_ledger.push({ id: randomUUID(), user_id: user, kind: "topup", delta_paise: 150_000, held_delta_paise: 0, batch_id: null, created_at: new Date(Date.now() - 9.1 * DAY).toISOString() });
  return out;
}
