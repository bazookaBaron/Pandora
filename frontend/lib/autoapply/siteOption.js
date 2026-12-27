/**
 * A job site's own option for a standard Setup question -> the Setup value it means, or null when there is none
 * (then only the site's wording is kept). Pure. Unsure is null: a wrong Setup value would go to every later form.
 */
import { SCHEMA_BY_KEY, checkAnswer, optionsOf } from "./setupOptions.js";

const DECLINE_RE = /\b(?:prefer not|rather not|(?:choose|elect|wish|want) not to|(?:do not|don t|not) (?:wish|want|care) to|decline|not disclos\w*|not specified)\b/;
const NOT_AN_ANSWER_RE = /^(?:other\b.*|n a|not (?:listed|applicable|in (?:the|this) list)|select\b.*|choose\b.*|none(?: of (?:the )?above)?|please\b.*)$/;
const plain = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** "Yes" / "No, I do not": the word stands alone or is followed by a comma, dash, colon or full stop. */
const yesNo = (s) => (/^\s*(yes|no)\s*(?:$|[,.;:(\u2013\u2014-])/i.exec(String(s ?? "")) || [])[1]?.toLowerCase() || null;

const BY_KEY = {
  "facts.gender": (t) => (/^(?:man|men|male|cis(?:gender)? (?:man|male))$/.test(t) ? "male"
    : /^(?:woman|women|female|cis(?:gender)? (?:woman|female))$/.test(t) ? "female"
      : /^(?:non ?binary|nonbinary)(?: .*)?$/.test(t) ? "non_binary" : null),
  "facts.veteran": (t, raw) => {
    if (/^(?:no )?i am not a (?:protected )?veteran\b|^not a (?:protected )?veteran\b/.test(t)) return "no";
    // "a veteran, but not a protected one" is neither yes nor no in Setup
    if (/\bnot\b/.test(t) && yesNo(raw) !== "no") return null;
    if (/^i (?:am|identify as) (?:a |one or more\b).*veteran/.test(t)) return "yes";
    return yesNo(raw);
  },
  "facts.disability": (t, raw) => (/\b(?:do not|don t) have (?:a |any )?disabilit/.test(t) ? "no"
    : /^(?:yes )?i have (?:a |or have had )?.*disabilit/.test(t) ? "yes" : yesNo(raw)),
  "facts.ethnicity": (t, raw) => {
    const s = plain(String(raw).replace(/\([^)]*\)/g, " "));
    if (/^south asian\b/.test(s)) return "south_asian";
    if (/^asian$/.test(s)) return "asian";
    if (/^(?:white|caucasian)$/.test(s)) return "white";
    if (/^(?:black|african american|black (?:or|and) african(?: american)?|black african american)$/.test(s)) return "black";
    if (/^(?:hispanic|latino|latinx|latina|hispanic (?:or |and )?latin\w*(?: .*)?)$/.test(s)) return "hispanic";
    if (/^middle eastern\b/.test(s)) return "middle_eastern";
    return /^(?:two or more|multiracial|mixed)\b/.test(s) ? "mixed" : null;
  },
};

export function setupValueFor(key, text) {
  const q = SCHEMA_BY_KEY.get(key);
  const t = plain(text);
  if (!q || !t) return null;
  const options = optionsOf(q);
  if (options.length) {
    const r = checkAnswer({ ...q, allowOther: false, numeric: undefined }, text);
    if (r.ok) return r.value || null;
    if (options.some((o) => o.value === "decline") && DECLINE_RE.test(t)) return "decline";
    if (BY_KEY[key]) return BY_KEY[key](t, text);
    return q.type === "yesno" ? yesNo(text) : null;
  }
  // a range ("0-15 days", "5+ years") is not one number
  if (q.type === "number" && !/^\d+(?:\.\d+)?\s*(?:days?|years?|yrs?|lpa)?$/i.test(String(text).trim())) return null;
  if (NOT_AN_ANSWER_RE.test(t)) return null;
  const r = checkAnswer(q, text);
  return r.ok ? r.value || null : null;
}
