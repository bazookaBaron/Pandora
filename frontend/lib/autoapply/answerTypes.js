/**
 * Answer kinds: kind -> validator, shared by the client (inline errors) and the server (questions.js,
 * needsYouForm.js parseSubmission, PUT /needs-you/:id). Pure, no Node or browser APIs.
 *
 *   checkKind(kind, raw, opts) -> { ok: true, value } | { ok: false, message }   (value is canonical text)
 *   opts: { min, max, maxLength, minLength, options, allowOther, pattern, today }
 * Kinds: text, textarea, number, email, tel, url, date, select, yesno, multiselect.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const clean = (v) => String(v ?? "").normalize("NFC").replace(CONTROL_RE, "").replace(/[ \t]+/g, " ").trim();

export const KINDS = ["text", "textarea", "number", "email", "tel", "url", "date", "select", "yesno", "multiselect"];
export const TEXT_LEN = 500;
export const TEXTAREA_LEN = 2000;
export const OTHER = "Other";
export const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** 10-digit Indian mobile or E.164-ish (+ then 8-15 digits). -> canonical string or null. */
export function normaliseTel(v) {
  const d = String(v ?? "").replace(/[\s\-().]/g, "");
  if (/^(\+91|91)[6-9]\d{9}$/.test(d) || /^0?[6-9]\d{9}$/.test(d)) return `+91${d.slice(-10)}`;
  if (/^\+[1-9]\d{7,14}$/.test(d)) return d;
  return null;
}

export function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const fin = (n) => (n === null || n === undefined || n === "" ? null : Number.isFinite(Number(n)) ? Number(n) : null);

function textCheck(v, opts, cap) {
  const maxLen = Math.min(fin(opts.maxLength) ?? cap, cap);
  if (v.length > maxLen) return { ok: false, message: `At most ${maxLen} characters.` };
  const minLen = fin(opts.minLength);
  if (minLen && v.length < minLen) return { ok: false, message: `At least ${minLen} characters.` };
  if (opts.pattern) {
    try {
      if (!new RegExp(String(opts.pattern).slice(0, 200), "u").test(v)) return { ok: false, message: "Doesn't match the format asked." };
    } catch { /* a bad site pattern is ignored */ }
  }
  return { ok: true, value: v };
}

/** Kinds answered by picking: a saved answer of one of these is only ever one of the site's own options. */
export const CHOICE_KINDS = ["select", "yesno", "multiselect"];

/**
 * "A, B" (or an array) -> the options it names, in the site's spelling; null when any part is not an option. The
 * longest option wins at each step, so an option that itself has a comma ("Bengaluru, India") stays whole.
 */
export function splitChoices(raw, options) {
  const list = (options || []).map((o) => (o && typeof o === "object" ? { value: String(o.value), label: String(o.label ?? o.value) } : { value: String(o), label: String(o) }));
  const names = list.flatMap((o) => [...new Set([o.value, o.label])].map((t) => ({ t: clean(t).toLowerCase(), value: o.value }))).filter((n) => n.t).sort((a, b) => b.t.length - a.t.length);
  const out = [];
  for (const part of Array.isArray(raw) ? raw : [raw]) {
    let rest = clean(part);
    while (rest) {
      const low = rest.toLowerCase();
      const hit = names.find((n) => low === n.t || (low.startsWith(n.t) && /^\s*,/.test(rest.slice(n.t.length))));
      if (!hit) return null;
      if (!out.includes(hit.value)) out.push(hit.value);
      rest = rest.slice(hit.t.length).replace(/^\s*,\s*/, "").trim();
    }
  }
  return out;
}

export function checkKind(kind, raw, opts = {}) {
  if (raw === null || raw === undefined) return { ok: true, value: "" };
  if (kind === "multiselect" && Array.isArray(opts.options) && opts.options.length) {
    const picked = splitChoices(raw, opts.options);
    if (picked) return { ok: true, value: picked.join(",") };
  }
  if (Array.isArray(raw)) raw = raw.join(", ");
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") return { ok: false, message: "Must be text or a number." };
  const v = clean(raw);
  if (!v) return { ok: true, value: "" };
  if (/[<>]/.test(v)) return { ok: false, message: "Remove < and > characters." };
  const today = opts.today || new Date();
  const k = KINDS.includes(kind) ? kind : "text";
  switch (k) {
    case "number": {
      const s = v.replace(/,/g, "");
      const n = Number(s);
      if (!/^-?\d+(\.\d+)?$/.test(s) || !Number.isFinite(n)) return { ok: false, message: "Enter a number." };
      const min = fin(opts.min) ?? 0;
      const max = fin(opts.max);
      if (n < min) return { ok: false, message: `Must be at least ${min}.` };
      if (max !== null && n > max) return { ok: false, message: `Must be at most ${max}.` };
      if (Math.abs(n) > 1e12) return { ok: false, message: "That number is too large." };
      return { ok: true, value: String(n) };
    }
    case "email":
      if (v.length > 254 || !EMAIL_PATTERN.test(v)) return { ok: false, message: "Enter a valid email, e.g. you@gmail.com." };
      return { ok: true, value: v };
    case "tel": {
      const t = normaliseTel(v);
      return t ? { ok: true, value: t } : { ok: false, message: "Enter a mobile number: 10 digits (India) or +country code." };
    }
    case "url": {
      let u;
      try { u = new URL(v); } catch { return { ok: false, message: "Enter a full link starting with https://" }; }
      if (!/^https?:$/.test(u.protocol) || !/\.[A-Za-z]{2,}$/.test(u.hostname) || v.length > 300) return { ok: false, message: "Enter a full link starting with https://" };
      return { ok: true, value: v };
    }
    case "date": {
      if (!isRealDate(v)) return { ok: false, message: "Pick a real date (day, month and year)." };
      const y = Number(v.slice(0, 4));
      if (y < 1940 || y > today.getFullYear() + 10) return { ok: false, message: "Check the year." };
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(opts.min || "")) && v < opts.min) return { ok: false, message: "That date is too early." };
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(opts.max || "")) && v > opts.max) return { ok: false, message: "That date is too late." };
      return { ok: true, value: v };
    }
    case "select":
    case "yesno": {
      const options = Array.isArray(opts.options) ? opts.options : [];
      if (!options.length) return textCheck(v, opts, TEXT_LEN);
      const hit = options.find((o) => norm(o.value) === norm(v) || norm(o.label) === norm(v));
      if (hit) return { ok: true, value: String(hit.value) };
      if (opts.allowOther) return textCheck(v, { ...opts, minLength: 1, pattern: null }, 120);
      return { ok: false, message: "Choose one of the options." };
    }
    case "multiselect": {
      const options = Array.isArray(opts.options) ? opts.options : [];
      const out = [];
      for (const p of v.split(",").map((s) => s.trim()).filter(Boolean)) {
        const hit = options.find((o) => norm(o.value) === norm(p) || norm(o.label) === norm(p));
        if (hit) { if (!out.includes(String(hit.value))) out.push(String(hit.value)); continue; }
        if (!opts.allowOther) return { ok: false, message: `"${p.slice(0, 40)}" is not one of the options. Please choose from the options.` };
        const t = textCheck(p, { minLength: 1 }, 60);
        if (!t.ok) return t;
        if (!out.includes(t.value)) out.push(t.value);
      }
      return { ok: true, value: out.join(",") };
    }
    case "textarea": return textCheck(v, opts, TEXTAREA_LEN);
    default: return textCheck(v, opts, TEXT_LEN);
  }
}

/** Keep only a safe, bounded kind descriptor (stored with a learned answer; also what the worker may send). */
export function cleanMeta(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) return null;
  const out = {};
  const label = clean(m.label).slice(0, 300);
  if (label && !/[<>]/.test(label)) out.label = label;
  if (KINDS.includes(m.kind)) out.kind = m.kind;
  for (const f of ["min", "max"]) if (fin(m[f]) !== null) out[f] = fin(m[f]);
  if (Array.isArray(m.options)) {
    const opts = m.options.slice(0, 300)
      .map((o) => (o && typeof o === "object" ? { value: clean(o.value ?? o.label).slice(0, 200), label: clean(o.label ?? o.value).slice(0, 200) } : { value: clean(o).slice(0, 200), label: clean(o).slice(0, 200) }))
      .filter((o) => o.value && !/[<>]/.test(o.value + o.label));
    if (opts.length) out.options = opts;
  }
  if (m.allowOther === true) out.allowOther = true;
  if (typeof m.pattern === "string" && m.pattern.length <= 200) out.pattern = m.pattern;
  return Object.keys(out).length ? out : null;
}

/**
 * Guess a question kind from its label when the worker sent no options/kind.
 * lists: { notice, gender, country } option arrays ({value,label}) from setupOptions.
 * -> { kind, options?, min?, max?, allowOther? } or null.
 */
export function inferFromLabel(label, lists = {}) {
  const n = norm(label);
  if (!n) return null;
  const yes = [{ value: "Yes", label: "Yes" }, { value: "No", label: "No" }];
  if (/\b(email|e mail)\b/.test(n) && !/\b(verify|code)\b/.test(n)) return { kind: "email" };
  if (/\b(phone|mobile|contact number|whatsapp)\b/.test(n)) return { kind: "tel" };
  if (/\b(linkedin|github|portfolio|website|url)\b/.test(n) && !/\b(why|describe)\b/.test(n)) return { kind: "url" };
  if (/\bnotice period\b/.test(n) && lists.notice) return { kind: "select", options: lists.notice, allowOther: true };
  if (/\b(ctc|salary|compensation|lpa)\b/.test(n)) return { kind: "number", min: 0, max: 1000 };
  if (/\b(years?|yrs?)\b.*\b(experience|exp)\b|\b(experience|exp)\b.*\b(years?|yrs?)\b|\btotal experience\b/.test(n)) return { kind: "number", min: 0, max: 60 };
  if (/\bgender\b/.test(n) && lists.gender) return { kind: "select", options: lists.gender, allowOther: true };
  if (/\bcountr(y|ies)\b/.test(n) && lists.country && !/\b(authori[sz]ed|visa)\b/.test(n)) return { kind: "select", options: lists.country, allowOther: true };
  if (/\b(relocat\w*|authori[sz]ed to work|legally authori[sz]ed|work authori[sz]ation|sponsorship|require (a )?visa)\b/.test(n)) return { kind: "yesno", options: yes };
  if (/^(are|do|did|have|has|will|would|can|could|is|were)\b/.test(n)) return { kind: "yesno", options: yes };
  if (/\bdate\b/.test(n)) return { kind: "date" };
  return null;
}
