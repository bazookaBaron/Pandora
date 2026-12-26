/**
 * Extra setup questions that depend on the user's field (PLAN-contracts.md section 5). Shared by the browser and the
 * server. Stored in aa_answers with source 'user'. All of them are optional: empty means unknown, and the apply worker
 * then never claims the licence, language or tool; it asks the user or skips that job.
 */
import { checkAnswer } from "./setupOptions.js";

const o = (value, label = value) => ({ value, label });
const YESNO = [o("yes", "Yes"), o("no", "No")];
const LIST_RE = "^[\\p{L}\\p{N}\\p{M} .,&+#/()'’:-]+$";
const LIST_MSG = "Use letters and numbers, with commas between items.";

const has = (...ids) => ({ field }) => ids.includes(field.id);
const LICENCE_FIELDS = has("finance", "banking", "healthcare", "legal", "education", "construction", "trades");
const LICENCE_EXAMPLE = {
  finance: "Chartered Accountant, CPA", banking: "NISM Series VIII, IRDAI agent", healthcare: "Registered Nurse, BLS",
  legal: "Bar Council of India", education: "B.Ed, CTET", construction: "PE, Licensed Site Engineer", trades: "Commercial driving licence",
};
const TOOLS_EXAMPLE = {
  product_project: "Jira, Figma, SQL", sales: "Salesforce, HubSpot", marketing: "Google Ads, HubSpot, Canva", finance: "Tally, SAP, Excel",
  banking: "Finacle, Excel", hr: "Workday, Naukri RMS", support: "Zendesk, Freshdesk", operations: "Excel, SAP", supply_chain: "SAP MM, Excel",
  consulting: "PowerPoint, Excel, Power BI", legal: "Westlaw, SCC Online", design: "Figma, Photoshop", content: "WordPress, Google Analytics",
  healthcare: "Epic, hospital records software", pharma: "Medidata Rave, SAS", education: "Google Classroom, Moodle", mechanical: "AutoCAD, SolidWorks",
  construction: "AutoCAD, Primavera", energy: "AutoCAD, ETAP", retail: "POS systems, Excel", hospitality: "Opera PMS, POS systems",
  trades: "Forklift, warehouse scanner", public: "Excel, Google Workspace",
};

export const FIELD_QUESTIONS = [
  { key: "facts.licences", label: "Licences and certificates you hold", type: "text", max: 300, pattern: LIST_RE, patternMsg: LIST_MSG, list: true,
    when: LICENCE_FIELDS, example: LICENCE_EXAMPLE, help: "Only what you hold today. We never claim one you do not list." },
  { key: "facts.licence_region", label: "Where they are valid", type: "text", max: 120, pattern: LIST_RE, patternMsg: LIST_MSG, placeholder: "e.g. India, Maharashtra",
    when: LICENCE_FIELDS, showWith: "facts.licences" },
  { key: "facts.languages_spoken", label: "Languages you speak at work", type: "text", max: 200, pattern: LIST_RE, patternMsg: LIST_MSG, list: true,
    placeholder: "e.g. English, Hindi, Tamil", when: has("sales", "support", "hospitality", "content") },
  { key: "facts.driving_licence", label: "Do you have a driving licence?", type: "yesno", options: YESNO, when: has("sales", "trades", "healthcare") },
  { key: "facts.own_vehicle", label: "Do you have your own vehicle?", type: "yesno", options: YESNO, when: has("sales", "trades", "healthcare") },
  { key: "facts.shifts", label: "Shifts you can work", type: "select", options: [o("any", "Any shift"), o("day", "Day only"), o("night", "Night only"), o("rotational", "Rotational")],
    when: has("support", "healthcare", "retail", "hospitality", "trades", "mechanical") },
  { key: "facts.travel_pct", label: "How much can you travel for work?", type: "select", options: [o("0", "None"), o("25", "Up to 25%"), o("50", "Up to 50%"), o("100", "Any amount")],
    when: has("sales", "consulting", "construction") },
  { key: "facts.team_size", label: "Largest team you have managed", type: "text", max: 5, pattern: "^\\d{1,5}$", patternMsg: "Enter a number, 0 if none.",
    inputMode: "numeric", placeholder: "e.g. 8", when: ({ years }) => years === "6-9" || years === "10+" },
  { key: "facts.sales_target", label: "Last sales target you carried", type: "text", max: 80, pattern: "^[\\p{L}\\p{N}\\p{Sc} .,%/+()-]+$", patternMsg: "Use letters and numbers.",
    placeholder: "e.g. ₹2 crore a year", when: has("sales") },
  { key: "facts.tools", label: "Tools you use at work", type: "text", max: 300, pattern: LIST_RE, patternMsg: LIST_MSG, list: true,
    when: ({ field }) => !field.tech, example: TOOLS_EXAMPLE },
  { key: "facts.portfolio_url", label: "Portfolio link", type: "text", max: 200, pattern: "^https?:\\/\\/[^\\s<>\"']+\\.[^\\s<>\"']+$", patternMsg: "Paste a full link that starts with https://",
    inputMode: "url", placeholder: "https://", when: has("design", "content") },
];
export const FIELD_QUESTION_KEYS = new Set(FIELD_QUESTIONS.map((q) => q.key));

/** The questions for this user, ready for a page (no functions). `field` = { id, tech } from the catalogue. */
export function fieldQuestionsFor({ field, years } = {}) {
  const f = field || { id: null, tech: true };
  return FIELD_QUESTIONS.filter((q) => q.when({ field: f, years: years || null })).map((q) => {
    const pub = { ...q };
    delete pub.when;
    delete pub.example;
    const ex = q.example && q.example[f.id];
    return ex ? { ...pub, placeholder: `e.g. ${ex}` } : pub;
  });
}

/** One answer -> { ok, value } ('' = clear it) using the same rules as every other setup answer. */
export function checkFieldAnswer(question, raw) {
  const r = checkAnswer(question, raw);
  if (!r.ok || !r.value || !question.list) return r;
  const seen = new Set();
  const items = r.value.split(",").map((s) => s.trim()).filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
  return { ok: true, value: items.join(", ") };
}
