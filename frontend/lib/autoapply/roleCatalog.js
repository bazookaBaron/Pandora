/** Server-side access to config/roleCatalog.json (29 fields, 561 roles). The browser loads the same file lazily. */
import fs from "node:fs";
import { isTechTitle } from "../techTitles.js";

export const CATALOG = JSON.parse(fs.readFileSync(new URL("../../config/roleCatalog.json", import.meta.url), "utf8"));
export const FIELDS = CATALOG.fields;
export const FIELD_BY_ID = new Map(FIELDS.map((f) => [f.id, f]));
export const MAX_ROLES = CATALOG.max_picks || 5;

const ROLE_BY_KEY = new Map();                         // lower-case role -> { role, fields: [id] }
for (const f of FIELDS) {
  for (const role of f.roles) {
    const k = role.toLowerCase();
    if (!ROLE_BY_KEY.has(k)) ROLE_BY_KEY.set(k, { role, fields: [] });
    ROLE_BY_KEY.get(k).fields.push(f.id);
  }
}
export const catalogRole = (name) => ROLE_BY_KEY.get(String(name || "").trim().toLowerCase()) || null;
/** Fields a role belongs to ([] for a role the user typed). */
export const fieldsOfRole = (name) => (catalogRole(name) || { fields: [] }).fields;

const ROLE_CHARS = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&+#/()'’-]*$/u;
/** One role typed or picked by the user -> { ok, value } with catalogue casing when it is a catalogue role. */
export function cleanRole(raw) {
  if (typeof raw !== "string") return { ok: false, message: "A role must be text." };
  const t = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  const hit = catalogRole(t);
  if (hit) return { ok: true, value: hit.role };
  if (t.length < 2 || t.length > 60) return { ok: false, message: "Use 2 to 60 characters for a role." };
  if (!ROLE_CHARS.test(t) || !/\p{L}\p{M}*\p{L}/u.test(t) || /\d{5,}/.test(t)) return { ok: false, message: "Use letters, numbers and simple punctuation for a role." };
  return { ok: true, value: t };
}

/** A list of roles -> { ok, value } | { ok: false, message }. Duplicates are dropped, order is kept. */
export function cleanRoles(list, max = MAX_ROLES) {
  if (!Array.isArray(list)) return { ok: false, message: "Roles must be a list." };
  const out = [];
  for (const r of list.slice(0, 50)) {
    const c = cleanRole(r);
    if (!c.ok) return c;
    if (!out.some((x) => x.toLowerCase() === c.value.toLowerCase())) out.push(c.value);
  }
  if (!out.length) return { ok: false, message: "Pick at least one role." };
  if (out.length > max) return { ok: false, message: `Pick at most ${max} roles.` };
  return { ok: true, value: out };
}

// ── words ───────────────────────────────────────────────────────────────────
const ALIAS = { sr: "senior", jr: "junior", snr: "senior", mgr: "manager", exec: "executive", engg: "engineering", eng: "engineer", dev: "developer", asst: "assistant", swe: "software engineer", sde: "software development engineer", sdet: "software development engineer test", mts: "member technical staff", fullstack: "full stack", frontend: "front end", backend: "back end", ux: "user experience", ui: "user interface", hr: "human resources", ml: "machine learning", ai: "artificial intelligence", qa: "quality assurance", sre: "site reliability engineer" };
const STOP = new Set(["and", "of", "the", "for", "in", "to", "a", "an", "i", "ii", "iii", "iv", "1", "2", "3"]);
/** Words that say nothing about the profession. */
const GENERIC = new Set(["senior", "junior", "associate", "assistant", "lead", "principal", "staff", "chief", "head", "director", "manager", "management", "executive",
  "officer", "specialist", "analyst", "engineer", "engineering", "developer", "development", "consultant", "coordinator", "representative", "supervisor", "administrator", "administration", "expert", "professional", "intern", "trainee",
  "fresher", "graduate", "apprentice", "team", "member", "technical", "technician", "service", "services", "operations", "support", "business", "general", "global", "regional", "area", "field", "partner", "advisor", "agent", "assistant", "vice", "president", "entry", "level", "grade", "quality", "project", "program", "product", "planning", "research", "systems", "system", "process", "design", "designer", "architect"]);

export const words = (t) => String(t || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu, " ").split(" ")
  .map((w) => w.replace(/^\.+|\.+$/g, "")).filter(Boolean).flatMap((w) => (ALIAS[w] || w).split(" ")).filter((w) => !STOP.has(w));
export const distinctive = (t) => words(t).filter((w) => !GENERIC.has(w) && w.length > 1);

export const TOKEN_FIELDS = new Map();                        // distinctive word -> Set(field ids)
for (const f of FIELDS) for (const r of f.roles) for (const w of distinctive(r)) {
  if (!TOKEN_FIELDS.has(w)) TOKEN_FIELDS.set(w, new Set());
  TOKEN_FIELDS.get(w).add(f.id);
}

/** Neighbouring fields: a title from one of these is allowed, but only as a close match (off by default). */
export const RELATED = {
  software: ["data_ai", "devops_it", "qa", "security", "erp_crm"], data_ai: ["software", "finance", "operations"], devops_it: ["software", "security"],
  qa: ["software"], security: ["devops_it", "software"], erp_crm: ["software", "consulting"], product_project: ["consulting", "operations", "design", "software"],
  sales: ["marketing", "support", "retail", "banking"], marketing: ["content", "sales", "design"], finance: ["banking", "consulting"], banking: ["finance", "sales"],
  hr: ["operations", "education"], support: ["sales", "operations"], operations: ["supply_chain", "support", "product_project"], supply_chain: ["operations"],
  consulting: ["product_project", "finance", "operations"], legal: ["finance"], design: ["marketing", "content"], content: ["marketing", "design"], healthcare: ["pharma"],
  pharma: ["healthcare"], education: ["content", "hr"], mechanical: ["construction", "energy"], construction: ["mechanical", "energy"], energy: ["mechanical", "construction"],
  retail: ["sales", "hospitality"], hospitality: ["retail", "support"], trades: ["supply_chain"], public: ["operations"],
};

// ── the field a user wants to work in (it can differ from the one they work in now) ──────────────────────────────────
/** Fields a wanted role points to. Works for typed roles too ("HR role" -> hr). [] = nothing known. */
export function guessFields(role) {
  const known = fieldsOfRole(role);
  if (known.length) return known;
  const n = new Map();
  for (const w of distinctive(role)) for (const f of TOKEN_FIELDS.get(w) || []) n.set(f, (n.get(f) || 0) + 1);
  const top = Math.max(0, ...n.values());
  if (top) return [...n].filter(([, c]) => c === top).map(([f]) => f);
  return isTechTitle(role) ? ["software"] : [];
}

/** Fields of all wanted roles, most wanted first; the current field wins a tie. */
export function wantedFields(roles = [], fieldId = null) {
  const n = new Map();
  for (const r of roles || []) for (const f of guessFields(r)) n.set(f, (n.get(f) || 0) + 1);
  return [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || (b === fieldId) - (a === fieldId));
}
/** The field to ask questions about and search in; the current field only when the roles say nothing. */
export const wantedField = (roles, fieldId = null) => wantedFields(roles, fieldId)[0] || fieldId || null;

/** True when the wanted roles are in another profession than the current one. */
export function isCareerChange(roles, fieldId) {
  if (!FIELD_BY_ID.has(fieldId)) return false;
  const want = wantedFields(roles, fieldId);
  if (!want.length || want.includes(fieldId)) return false;
  return !want.some((f) => (RELATED[fieldId] || []).includes(f) || (RELATED[f] || []).includes(fieldId));
}

/** Catalogue roles listed under a tech field that are not tech jobs. */
const NOT_TECH = new Set(["data entry operator", "mis executive", "reporting analyst", "crm manager", "it asset manager"]);
/** true / false for a wanted role, null when nothing is known about it. */
export function isTechRole(role) {
  if (NOT_TECH.has(String(role || "").trim().toLowerCase())) return false;
  const fields = guessFields(role);
  if (!fields.length) return null;
  return fields.every((f) => FIELD_BY_ID.get(f).tech) || (!fieldsOfRole(role).length && isTechTitle(role));
}
