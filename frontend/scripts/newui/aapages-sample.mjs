// Made-up rows for the smaller Auto Apply pages of the sample server: questions, saved answers, answers of a batch, logins, mail,
// interviews, heartbeats (see dev.mjs; /api/__dev?more=0 leaves them all out).
import { learnedKey } from "../../lib/autoapply/questions.js";

const H = 3600_000, D = 24 * H;
const at = (ms) => new Date(Date.now() + ms).toISOString();
const LONG = "Describe a time when you took over the month-end close of a business unit whose ledgers were incomplete, and what you changed so that it did not happen again (please be specific about your own part)";

export function moreRows(user, tasks = []) {
  const t = tasks.filter((x) => x.batch_id.endsWith("2")), job = (i) => t[i % Math.max(t.length, 1)] || { id: null, batch_id: null };
  const ask = (i, question, extra = {}) => ({ id: `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`, user_id: user, kind: "question", task_id: job(i).id, batch_id: null, created_at: at(-2 * D + i * 1000), resolved_at: null, payload: { question, question_key: learnedKey(question), ...extra } });
  const saved = (i, label, answer, meta) => ({ user_id: user, question_key: learnedKey(label), answer, source: "user", updated_at: at(-i * D), meta: { label, ...meta } });
  const used = (i, label, type, options, answer, source) => ({ user_id: user, batch_id: job(0).batch_id, task_id: job(i).id, question_key: learnedKey(label), label, type, options, answer, source, created_at: at(-3 * D + i) });
  const mail = (id, ago, kind, category, company, subject, more = {}) => ({ id, user_id: user, kind, category, company, subject, sender: `careers@${company.toLowerCase().replace(/\W+/g, "")}.example`, from_name: `${company} Careers`, received_at: at(-ago), read_at: null, codes: [], links: [], is_human: false, has_attachments: false, expires_at: at(30 * D), text_excerpt: "Hello Asha,\n\nThank you for your interest. Please see the details below and get back to us if anything is unclear.\n\nRegards,\nTalent team", details: null, ...more });
  const iv = (id, company, more) => ({ id, user_id: user, mail_event_id: id, company, role: "Senior Accountant", starts_at: null, ends_at: null, timezone: null, tz_assumed: false, time_text: null, duration_min: 45, meeting_url: null, meeting_provider: null, schedule_url: null, location: null, mode: "video", round: "Round 1", interview_type: "hiring_manager", source: "mail", created_at: at(-D), ...more });
  const beat = (component, status, ago, stats) => ({ component, status, last_seen: at(-ago), updated_at: at(-ago), stats });
  return {
    aa_needs_you: [
      ask(1, "Have you worked with SAP FICO for at least two full year-end closes?", { input_type: "radio", options: ["Yes", "No"], required: true }),
      ask(2, "Which of these tax areas have you handled?", { input_type: "checkbox", options: ["GST", "TDS", "Transfer pricing", "Customs duty"] }),
      ask(3, "What is the highest certification you hold?", { input_type: "select", options: ["CA", "CMA", "ACCA", "None of these"], required: true }),
      ask(4, LONG, { input_type: "textarea" }),
      ask(5, "Link to a sample of your work", { input_type: "text", kind: "url" }),
      ask(6, "How many people have you managed?", { input_type: "number" }),
    ],
    learned: [
      saved(1, "Are you willing to work from the Pune office three days a week?", "Yes", { kind: "yesno", options: [{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }] }),
      saved(2, "Which accounting tools do you use?", "Tally,SAP", { kind: "multiselect", options: ["Tally", "SAP", "Zoho Books", "QuickBooks"].map((v) => ({ value: v, label: v })) }),
      saved(3, LONG, "I rebuilt the opening balances from bank statements and supplier confirmations, agreed them with the auditor, then set a checklist with an owner for each ledger. ".repeat(3).trim(), { kind: "textarea" }),
      saved(4, "Number of audits you have led", "6", { kind: "number", min: 0, max: 200 }),
      saved(5, "Preferred shift", "General", { kind: "select", options: [] }),
    ],
    aa_task_answers: t.length ? [
      ...[0, 1, 2].map((i) => used(i, "How did you hear about us?", "select", ["Company website", "LinkedIn", "A friend", "Job board"], i === 2 ? "Job board" : "Company website", "guess")),
      used(1, "Are you comfortable with quarterly travel to plants?", "radio", ["Yes", "No"], "Yes", "guess"),
      used(0, "Total years of experience", "number", [], "4", "profile"),
      used(3, LONG, "textarea", [], "I rebuilt the opening balances from bank statements.", "profile"),
      used(4, "Department", "select", [], "Finance", "profile"),
    ] : [],
    aa_portal_accounts: [["kestrel.wd3.myworkdayjobs.com", "active"], ["boards.greenhouse.io/tamarindfoods", "pending_verify"], ["careers.ironwoodcement.example", "locked"], ["jobs.bluepeak-retail-and-distribution-holdings.example", "user_supplied"], ["northway.taleo.net", "active"], ["career5.successfactors.eu/quillstone", "active"], ["marigold.icims.com", "active"]]
      .map(([tenant_host, status], i) => ({ user_id: user, tenant_host, status, login_email: "asha.e@mail.example.test", created_at: at(-i * D), last_used_at: i % 2 ? null : at(-i * D), secret_ciphertext: "sample" })),
    aa_mail_events: [
      mail(9001, 2 * H, "interview", "important", "Kestrel Logistics", "Interview invitation: Senior Accountant"),
      mail(9002, 5 * H, "assessment", "important", "Tamarind Foods", "Complete your online test", { details: { platform: "HackerRank", role: "Accounts Payable Executive", deadline_at: at(20 * H), deadline_has_time: true, duration_min: 60, test_url: "https://tests.example.test/abc" } }),
      mail(9003, 26 * H, "offer", "important", "Ironwood Cement", "Your offer letter", { has_attachments: true, details: { role: "Cost Accountant", ctc_text: "9.5 LPA", joining_date: at(40 * D).slice(0, 10), respond_by: at(5 * D) } }),
      mail(9004, 30 * H, "interview", "important", "Bluepeak Retail", "Choose a time to talk with our finance lead about the GST Executive position in Pune and Mumbai"),
      mail(9005, 50 * H, "action", "important", "Northway Textiles", "Upload your certificates", { details: { url: "https://docs.example.test/upload" } }),
      mail(9006, 70 * H, "rejection", "rejected", "Quillstone Bank", "Update on your application", { read_at: at(-60 * H) }),
      mail(9007, 80 * H, null, "code", "Marigold Health", "Your verification code", { codes: ["481920"], links: ["https://verify.example.test/x", "javascript:alert(1)"], text_excerpt: "" }),
      mail(9008, 9 * D, "interview", "important", "Sunrise Pumps", "Interview confirmed", { read_at: at(-8 * D) }),
    ],
    aa_interviews: [
      iv(9001, "Kestrel Logistics", { starts_at: at(28 * H), time_text: "tomorrow, 3 pm", tz_assumed: true, meeting_url: "https://meet.google.com/abc-defg-hij", meeting_provider: "google_meet", schedule_url: "https://cal.example.test/re" }),
      iv(9004, "Bluepeak Retail", { schedule_url: "https://cal.example.test/pick", role: "GST Executive" }),
      iv(9008, "Sunrise Pumps", { starts_at: at(-7 * D), mode: "onsite", location: "Plot 14, MIDC Bhosari, Pune", interview_type: "hr" }),
    ],
    aa_health: [beat("discovery", "ok", 2 * H, { interval_s: 14400, jobs: 5210 }), beat("worker:1", "ok", 9 * H, { interval_s: 60 }), beat("worker:2", "error", 30_000, { interval_s: 60, last_error: "Browser did not start: the disk is full on this machine, 0 bytes free" }), beat("mail", "warn", 40_000, { interval_s: 300, queue: 12 })],
  };
}
/** Job titles of the sample account; the real list needs an AI service. */
export const sampleTitles = async () => ({ source: "ai", titles: [["Business Analyst", "same", true], ["Business Systems Analyst", "same", true], ["Process Analyst", "same", true], ["Operations Analyst", "close", false], ["Junior Product Manager", "close", false], ["Business Intelligence and Reporting Analyst", "close", false]].map(([t, kind, on]) => ({ t, kind, on })) });
