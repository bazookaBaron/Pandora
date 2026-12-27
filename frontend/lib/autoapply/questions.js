/**
 * AutoApply standard question list (contract: docs/autoapply-contract.md, "Standard answers").
 * The schema itself (keys, types, options, validation) lives in ./setupOptions.js, shared with the Setup page.
 * `fields.*` map 1:1 to answers.json -> fields in the bot; `facts.*` are typed facts the bot uses to answer
 * screening questions (cloud_hunter/saas/worker/profile_build.py).
 *
 * Learned answers (from needs-you) use keys `q.<sha1(normalised label)[:16]>`.
 */
import crypto from "node:crypto";
import { QUESTIONS as SCHEMA, checkAnswer, cleanText, optionsOf, MAX_FREE_LEN, isRequired, missingRequired, NOTICE_DAYS, GENDERS, COUNTRIES } from "./setupOptions.js";
import { checkKind, cleanMeta, inferFromLabel } from "./answerTypes.js";

export const QUESTIONS = SCHEMA;
export const QUESTION_BY_KEY = new Map(QUESTIONS.map((q) => [q.key, q]));

export const LEARNED_KEY_RE = /^q\.[0-9a-f]{16}$/;

/** Label normalisation shared with the Python side (results.norm_label): NFKC, lowercase, every run of non [a-z0-9]
 *  chars -> one space, trimmed. ONLY when nothing is left (a label with no Latin letter or digit, e.g. Japanese or
 *  Russian) letters and numbers of every script are kept instead, so two such questions never share one key. Keys of
 *  labels with any [a-z0-9] never change: saved answers are stored under them. */
export function normaliseLabel(label) {
  const s = String(label || "").normalize("NFKC").toLowerCase();
  return s.replace(/[^a-z0-9]+/g, " ").trim() || s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function learnedKey(label) {
  return "q." + crypto.createHash("sha1").update(normaliseLabel(label), "utf8").digest("hex").slice(0, 16);
}

export function isValidKey(key) {
  return QUESTION_BY_KEY.has(key) || LEARNED_KEY_RE.test(String(key || ""));
}

/** Public list with options expanded (the client re-checks answers with setupOptions.js). */
export function publicQuestions() {
  return QUESTIONS.map((q) => (q.options ? { ...q, options: optionsOf(q) } : { ...q }));
}

export { missingRequired };

/** True when this standard question is required, given the user's other answers. */
export function isRequiredKey(key, answers = {}) {
  const q = QUESTION_BY_KEY.get(key);
  return !!q && isRequired(q, answers);
}

const INFER_LISTS = {
  notice: NOTICE_DAYS,
  gender: GENDERS,
  country: COUNTRIES.map((c) => ({ value: c, label: c })),
};

/** Kind descriptor for a question label the worker sent without options / kind. */
export const inferKind = (label) => inferFromLabel(label, INFER_LISTS);

/** The stored meta of a learned answer (kind, options, limits, label), cleaned. */
export const metaOf = (m) => cleanMeta(m);

/**
 * Validate one answer. Returns { ok: true, value: string|null } (null = delete)
 * or { ok: false, message }. `meta` (optional) is the kind descriptor of a learned question
 * ({kind, options, min, max, allowOther, pattern}); a typed "Other" is accepted under the same validation.
 */
export function validateAnswer(key, value, meta = null) {
  if (!isValidKey(key)) return { ok: false, message: `Unknown question key: ${key}` };
  const q = QUESTION_BY_KEY.get(key);
  if (!q) {
    // learned answer: validated by the kind it was asked as (text when unknown), cleaned and length-limited
    if (value === null || value === undefined) return { ok: true, value: null };
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" && !Array.isArray(value)) {
      return { ok: false, message: `${key}: answer must be a string or number.` };
    }
    const m = cleanMeta(meta) || {};
    const kind = m.kind || "text";
    // a question asked with the site's own options takes one of them; typed text only where the dropdown was
    // inferred from the label (allowOther stored true)
    const r = checkKind(kind, value, { ...m, allowOther: m.allowOther === true });
    if (!r.ok) return { ok: false, message: `${m.label || "Answer"}: ${r.message}` };
    if (r.value.length > MAX_FREE_LEN) return { ok: false, message: `${key}: answer is too long.` };
    return { ok: true, value: r.value || null };
  }
  const r = checkAnswer(q, value);
  if (!r.ok) return { ok: false, message: `${q.label}: ${r.message}` };
  return { ok: true, value: r.value || null };
}
