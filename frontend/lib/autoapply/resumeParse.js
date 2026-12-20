/**
 * Resume -> profile draft. Free by default: text extraction with pdf-parse
 * (PDF) or jszip (DOCX), then a rule-based extractor. An LLM pass is optional
 * (AA_RESUME_AI=gemini|openai|anthropic plus that provider's API key) and only
 * fills gaps the rules left; any AI failure falls back to the rule draft.
 */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /(\+?\d{1,3}[\s-]?)?(\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,5}/;
const URL_RE = /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s,;|)]*)?)/gi;

const SECTION_RE = {
  skills: /^(technical\s+)?skills(\s*&\s*\w+)?|^core competencies|^technologies|^tech stack/i,
  experience: /^(work\s+|professional\s+)?experience|^employment( history)?|^work history/i,
  education: /^education|^academic/i,
  projects: /^projects?/i,
  summary: /^(professional\s+)?summary|^profile|^objective|^about( me)?/i,
  other: /^(certifications?|achievements?|awards?|publications?|languages?|interests|hobbies|activities|positions of responsibility|extra-?curricular)/i,
};

const DEGREE_RE = /\b(b\.?\s?tech|b\.?\s?e\b|b\.?\s?sc|bachelor[^,\n]*|m\.?\s?tech|m\.?\s?sc|m\.?\s?s\b|master[^,\n]*|mba|ph\.?\s?d|bca|mca|diploma)/i;

export async function extractText(buffer, ext) {
  if (ext === "pdf") {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: Buffer.from(buffer) });
    try {
      const r = await parser.getText();
      return (r && r.text) || "";
    } finally {
      await parser.destroy().catch(() => {});
    }
  }
  if (ext === "docx") {
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(buffer);
    const f = zip.file("word/document.xml");
    if (!f) return "";
    const xml = await f.async("string");
    return xml
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
  }
  return "";
}

function splitSections(lines) {
  const out = { header: [], skills: [], experience: [], education: [], projects: [], summary: [], other: [] };
  let cur = "header";
  for (const line of lines) {
    const t = line.replace(/[:\s]+$/, "").trim();
    const isHeading = t.length > 0 && t.length <= 40 && !/[.@]/.test(t) && !/:\s*\S/.test(line);
    let hit = null;
    if (isHeading) for (const [k, re] of Object.entries(SECTION_RE)) if (re.test(t)) { hit = k; break; }
    if (hit) { cur = hit; continue; }
    out[cur].push(line);
  }
  return out;
}

function guessName(headerLines) {
  for (const raw of headerLines.slice(0, 6)) {
    const l = raw.replace(/\s+/g, " ").trim();
    if (!l || EMAIL_RE.test(l) || /\d{4}/.test(l) || /https?:|www\.|linkedin|github/i.test(l)) continue;
    const words = l.split(" ");
    if (words.length >= 1 && words.length <= 4 && words.every((w) => /^[A-Za-z][A-Za-z.'-]*$/.test(w))) {
      return words.map((w) => (w === w.toUpperCase() && w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join(" ");
    }
  }
  return "";
}

function experienceYears(text) {
  const m = /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)(?:\s+of)?\s+(?:\w+\s+){0,3}experience/i.exec(text);
  if (m) return Number(m[1]);
  // fall back to the span of years in the experience section
  return null;
}

function yearsFromRanges(lines, now = new Date()) {
  const yr = now.getUTCFullYear();
  let min = Infinity;
  let max = -Infinity;
  const re = /\b((?:19|20)\d{2})\s*(?:-|–|—|to)\s*((?:19|20)\d{2}|present|current|now|till date)/gi;
  for (const l of lines) {
    let m;
    while ((m = re.exec(l))) {
      const a = Number(m[1]);
      const b = /^\d/.test(m[2]) ? Number(m[2]) : yr;
      if (a <= b) { min = Math.min(min, a); max = Math.max(max, b); }
    }
  }
  return Number.isFinite(min) ? Math.max(0, max - min) : null;
}


// ── current role (title + company) from the experience section ─────────────
const MONTHS_RE = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE_TOKEN = `(?:${MONTHS_RE}\\s+)?(?:19|20)\\d{2}|\\d{1,2}[/-](?:19|20)\\d{2}`;
const DATE_RANGE_RE = new RegExp(`(?:${DATE_TOKEN})\\s*(?:-|–|—|to)\\s*(?:${DATE_TOKEN}|present|current|now|till date|ongoing)`, "i");
const DATE_ANY_RE = new RegExp(`\\b(?:${DATE_TOKEN})\\b`, "gi");
const TITLE_WORD_RE = /\b(engineer|developer|programmer|analyst|manager|lead|intern|trainee|consultant|architect|designer|scientist|administrator|specialist|associate|executive|officer|director|head|sde|sdet|tester|qa|devops|sre|researcher|professor|lecturer|teacher|coordinator|supervisor|president|founder|co-?founder|owner|assistant|representative|technician|accountant|auditor|writer|editor|strategist|advisor|trainer|mentor)\b/i;

/** a value that can stand as a job title or company name (not a bare year/date, a bullet or a sentence) */
function plausibleName(t) {
  const v = String(t || "").trim();
  if (v.length < 2 || v.length > 80) return false;
  if (!/[A-Za-z]/.test(v)) return false;
  if (/^[-•*·▪]/.test(v) || /[.!?]\s+[A-Z]/.test(v) || v.split(/\s+/).length > 10) return false;
  return true;
}
const tidy = (t) => String(t || "").replace(/[\t ]+/g, " ").replace(/^[\s,|:@·•–—-]+|[\s,|:@·•–—-]+$/g, "").trim();

/**
 * Best-effort { title, company } of the most recent job. Handles "Title, Company  2022 - 2026", "Company | Title",
 * and the stacked layout "Company" / "Title   2022 - 2026". Returns "" for what it cannot tell (never a date).
 */
export function currentRole(lines) {
  const ls = (lines || []).map((l) => String(l).trim()).filter(Boolean).slice(0, 40);
  const isBullet = (l) => /^[-•*·▪]/.test(l);
  let at = ls.findIndex((l) => !isBullet(l) && DATE_RANGE_RE.test(l));
  if (at < 0) at = ls.findIndex((l) => !isBullet(l) && l.length <= 120);
  if (at < 0) return { title: "", company: "" };
  const strip = (l) => tidy(l.replace(DATE_RANGE_RE, " ").replace(DATE_ANY_RE, " ").replace(/\(\s*\)|\[\s*\]/g, " "));
  const around = (i) => (i >= 0 && i < ls.length && !isBullet(ls[i]) && !DATE_RANGE_RE.test(ls[i]) && plausibleName(tidy(ls[i])) ? tidy(ls[i]) : "");
  let idx = at;
  let rest = strip(ls[at]);
  if (!rest) {
    // a line of dates only: the role sits on the line above it (or, failing that, below)
    idx = around(at - 1) ? at - 1 : around(at + 1) ? at + 1 : at;
    rest = idx === at ? "" : strip(ls[idx]);
  }
  const prev = around(idx - 1);
  const next = around(idx + 1);
  let title = "";
  let company = "";
  const parts = rest.split(/\s+(?:at|@|\||–|—|-)\s+|\s*\|\s*|,\s+/i).map(tidy).filter(Boolean);
  if (parts.length >= 2) {
    const tIdx = parts.findIndex((x) => TITLE_WORD_RE.test(x));
    if (tIdx >= 0) { title = parts[tIdx]; company = parts.find((_, i) => i !== tIdx) || ""; }
    else { [title, company] = parts; }
  } else if (parts.length === 1) {
    if (TITLE_WORD_RE.test(parts[0])) { title = parts[0]; company = prev && !TITLE_WORD_RE.test(prev) ? prev : next && !TITLE_WORD_RE.test(next) ? next : ""; }
    else { company = parts[0]; title = [prev, next].find((x) => x && TITLE_WORD_RE.test(x)) || ""; }
  }
  title = plausibleName(title) ? title.slice(0, 80) : "";
  company = plausibleName(company) ? company.slice(0, 80) : "";
  return { title, company };
}

// ── structured experience / education ──────────────────────────────────────
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const RANGE_RE = new RegExp(`(${DATE_TOKEN})\\s*(?:-|–|—|to)\\s*(${DATE_TOKEN}|present|current|now|till date|to date|ongoing)`, "i");
const LOC_WORDS = /^(india|remote|hybrid|onsite|on-site|usa|us|uk|bengaluru|bangalore|pune|mumbai|hyderabad|chennai|delhi|new delhi|noida|gurgaon|gurugram|kolkata|ahmedabad|kochi|jaipur|chandigarh|indore|coimbatore|thiruvananthapuram|bhubaneswar|nagpur|mysuru|mysore|vadodara|lucknow|patna|silchar|guwahati)$/i;
/** 'Aug 2024' / '08/2024' / '2024' / 'Present' -> 'YYYY-MM' | 'Present' | '' */
function monthOf(t) {
  const v = String(t || "").trim().toLowerCase();
  if (!v) return "";
  if (/^(present|current|now|till date|to date|ongoing)$/.test(v)) return "Present";
  let m = /^([a-z]{3})[a-z]*\.?\s+(\d{4})$/.exec(v);
  if (m && MON.includes(m[1])) return `${m[2]}-${String(MON.indexOf(m[1]) + 1).padStart(2, "0")}`;
  m = /^(\d{1,2})[/-](\d{4})$/.exec(v);
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${m[1].padStart(2, "0")}`;
  m = /^(\d{4})$/.exec(v);
  return m ? `${m[1]}-01` : "";
}
const isBulletLine = (l) => /^[-•*·▪●◦➢►✓]/.test(String(l).trim());
const cleanBullet = (l) => String(l).trim().replace(/^[-•*·▪●◦➢►✓]\s*/, "");

/** The longest known title inside `text` (titles: lowercase list), or a "<Words> Engineer II"-style phrase. */
function findTitle(text, titles) {
  const low = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  let best = null;
  for (const t of titles) {
    const i = low.indexOf(` ${t} `);
    if (i >= 0 && (!best || t.length > best.t.length)) best = { t, i };
  }
  if (best) {
    // keep a level suffix that follows (II, III, 2, Senior...) and the original casing
    const start = best.i;
    let end = start + best.t.length;
    const tail = /^ (i{1,3}|iv|v|[1-5]|[a-z]?\d)(?=[ ,|]|$)/i.exec(low.slice(end));
    if (tail) end += tail[0].length;
    const orig = ` ${text.replace(/\s+/g, " ")} `.slice(start + 1, end + 1).trim();
    return { title: orig, before: ` ${text.replace(/\s+/g, " ")} `.slice(0, start + 1).trim(), after: ` ${text.replace(/\s+/g, " ")} `.slice(end + 1).trim() };
  }
  const m = new RegExp(`((?:[A-Z][\\w+#./&-]*\\s+){0,4}(?:${TITLE_WORD_RE.source.slice(3, -3)})(?:\\s+(?:I{1,3}|IV|[1-5]))?)(?=[\\s,|]|$)`, "i").exec(text);
  if (!m) return null;
  let words = m[1].trim().split(/\s+/);
  while (words.length > 1 && LOC_WORDS.test(words[0].replace(/,$/, ""))) words = words.slice(1);
  const title = words.join(" ");
  const at = text.indexOf(title);
  return { title, before: text.slice(0, at).trim(), after: text.slice(at + title.length).trim() };
}

/**
 * Experience section lines -> [{ company, title, location, start, end, current, description }].
 * A role starts at a non-bullet line with a date range. Handles "Company, City Title 2022–Present",
 * "Title | Company | dates", stacked "Company" / "Title dates", and promotions ("Title I 2022–2025" under the
 * same company). Bullets until the next role become its description.
 */
export function parseExperience(lines, titles = []) {
  const ls = (lines || []).map((l) => String(l).replace(/\s+/g, " ").trim()).filter(Boolean);
  const tl = titles.map((t) => String(t).toLowerCase()).filter((t) => t.length >= 3);
  const out = [];
  let cur = null;
  let lastCompany = "";
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    const r = !isBulletLine(l) && RANGE_RE.exec(l);
    if (!r) {
      if (!cur) continue;
      // a stray company line right before the next dated line belongs to the next role
      const nextDated = i + 1 < ls.length && !isBulletLine(ls[i + 1]) && RANGE_RE.test(ls[i + 1]);
      if (!isBulletLine(l) && nextDated && plausibleName(l) && l.split(" ").length <= 8) { lastCompany = tidy(l.split(",")[0]); cur._pendingCompany = tidy(l); continue; }
      if (!cur.title && !isBulletLine(l) && TITLE_WORD_RE.test(l) && plausibleName(l)) { cur.title = tidy(l); continue; }
      cur._desc.push(cleanBullet(l));
      continue;
    }
    const start = monthOf(r[1]);
    const endRaw = monthOf(r[2]);
    const rest = tidy(l.replace(r[0], " ").replace(/\(\s*\)/g, " "));
    const pending = cur && cur._pendingCompany;
    let title = "", company = "", location = "";
    const parts = rest.split(/\s*\|\s*|\s+(?:at|@)\s+|\s+[–—]\s+/i).map(tidy).filter(Boolean);
    if (parts.length >= 2) {
      const ti = parts.findIndex((x) => TITLE_WORD_RE.test(x));
      title = ti >= 0 ? parts[ti] : parts[0];
      const others = parts.filter((_, k) => k !== (ti >= 0 ? ti : 0));
      company = others[0] || "";
      location = others[1] || "";
    } else if (rest) {
      const f = findTitle(rest, tl);
      if (f) {
        title = f.title;
        const head = tidy(f.before || f.after);
        if (head) { const segs = head.split(",").map(tidy).filter(Boolean); company = segs[0] || ""; location = segs.slice(1).join(", "); }
      } else {
        const segs = rest.split(",").map(tidy).filter(Boolean);
        company = segs[0] || ""; location = segs.slice(1).join(", ");
      }
    }
    if (pending) {
      const segs = pending.split(",").map(tidy).filter(Boolean);
      if (!company) { company = segs[0] || ""; location = location || segs.slice(1).join(", "); }
      else if (!title && TITLE_WORD_RE.test(pending)) title = pending;
    }
    // "Company" on its own line above the first dated line
    if (!company && !cur && i > 0 && !isBulletLine(ls[i - 1]) && plausibleName(ls[i - 1]) && !TITLE_WORD_RE.test(ls[i - 1])) {
      const segs = ls[i - 1].split(",").map(tidy).filter(Boolean); company = segs[0]; location = location || segs.slice(1).join(", ");
    }
    if (!company && TITLE_WORD_RE.test(company + title) === false && title && !TITLE_WORD_RE.test(title)) { company = title; title = ""; }
    if (!company) company = lastCompany;        // promotion within the same firm
    if (company) lastCompany = company;
    if (cur) { delete cur._pendingCompany; }
    cur = { company: company.slice(0, 120), title: title.slice(0, 120), location: location.slice(0, 120), start, end: endRaw === "Present" ? "" : endRaw, current: endRaw === "Present", _desc: [] };
    out.push(cur);
    if (out.length >= 30) break;
  }
  return out.map(({ _desc, _pendingCompany, ...e }) => ({ ...e, description: _desc.join("\n").slice(0, 2000) }))
    .filter((e) => e.company || e.title);
}

const DEG_CANON = [
  [/\bdual degree\b/i, "Dual Degree (B.Tech + M.Tech)"], [/\bintegrated\s+m\.?\s?tech/i, "Integrated M.Tech"],
  [/\bm\.?\s?tech\b|master of technology/i, "M.Tech"], [/\bb\.?\s?tech\b|bachelor of technology/i, "B.Tech"],
  [/\bm\.?\s?e\.?(?=[\s,(]|$)|master of engineering/i, "M.E."], [/\bb\.?\s?e\.?(?=[\s,(]|$)|bachelor of engineering/i, "B.E."],
  [/\bm\.?\s?sc\b|master of science/i, "M.Sc"], [/\bb\.?\s?sc\b|bachelor of science/i, "B.Sc"], [/\bmca\b/i, "MCA"], [/\bbca\b/i, "BCA"],
  [/\bmba\b/i, "MBA"], [/\bpgdm\b/i, "PGDM"], [/\bph\.?\s?d\b|doctor of philosophy/i, "Ph.D"], [/\bm\.?\s?com\b/i, "M.Com"], [/\bb\.?\s?com\b/i, "B.Com"],
  [/\bbba\b/i, "BBA"], [/\bm\.?\s?s\.?(?=[\s,(]|$)/i, "MS"], [/\bmbbs\b/i, "MBBS"], [/\bdiploma\b/i, "Diploma"],
  [/\b(class|std\.?|grade)\s*xii\b|\b12th\b|\bhsc\b|senior secondary/i, "Class 12"], [/\b(class|std\.?|grade)\s*x\b|\b10th\b|\bssc\b|\bmatric/i, "Class 10"],
  [/\bb\.?\s?a\.?(?=[\s,(]|$)|bachelor of arts/i, "BA"], [/\bm\.?\s?a\.?(?=[\s,(]|$)|master of arts/i, "MA"],
];
const SCHOOL_RE = /universit|college|institute|\biit\b|\bnit\b|\biiit\b|\bbits\b|school|vidyalaya|academy|polytechnic|iisc|iiser/i;
const SCORE_RE = /(\d{1,2}(?:\.\d{1,2})?)\s*(?:\/\s*10\s*)?(cgpa|cpi|gpa|sgpa)|(?:cgpa|cpi|gpa)\s*[:\-]?\s*(\d{1,2}(?:\.\d{1,2})?)|(\d{2}(?:\.\d{1,2})?)\s*%/i;
const LEVEL = { "Ph.D": 6, "M.Tech": 5, "M.E.": 5, "MS": 5, "M.Sc": 5, "MCA": 5, "MBA": 5, "PGDM": 5, "M.Com": 5, "MA": 5, "Integrated M.Tech": 5, "Dual Degree (B.Tech + M.Tech)": 5,
  "B.Tech": 4, "B.E.": 4, "B.Sc": 4, "BCA": 4, "B.Com": 4, "BBA": 4, "BA": 4, "MBBS": 4, "Diploma": 3, "Class 12": 2, "Class 10": 1 };
export const degreeLevel = (d) => LEVEL[d] ?? (/^m|master|pg/i.test(String(d || "")) ? 5 : /^b|bachelor/i.test(String(d || "")) ? 4 : 3);

/** Strip dates, scores and status words from a school / branch fragment. */
const scrubEdu = (t) => tidy(String(t || "")
  .replace(RANGE_RE, " ").replace(SCORE_RE, " ").replace(/\b(19|20)\d{2}\b/g, " ")
  .replace(/\b(graduated|graduating|expected|currently pursuing|pursuing|ongoing|present|completed|passed|batch|class of|cgpa|gpa|percentage)\b/gi, " ")
  .replace(new RegExp(`\\b${MONTHS_RE}(?=\\s|$)`, "gi"), " ").replace(/\s{2,}/g, " "));

/**
 * Education section lines -> [{ degree, field, school, start_year, end_year, score, pursuing }], highest level first.
 * An entry starts at each degree line; the school is the institution line next to it (above or below).
 */
export function parseEducation(lines, now = new Date()) {
  const ls = (lines || []).map((l) => String(l).replace(/\s+/g, " ").trim()).filter(Boolean);
  const out = [];
  let pendingSchool = "";
  let cur = null;
  for (const l of ls) {
    const canon = DEG_CANON.find(([re]) => re.test(l));
    if (canon && !(SCHOOL_RE.test(l) && !/\b(in|of)\b/i.test(l) && cur && !cur.school)) {
      const m = canon[0].exec(l);
      let field = "";
      const after = l.slice(m.index + m[0].length);
      const fm = /^\s*(?:\.|,|-|–|:)?\s*(?:\(([^)]+)\)|(?:in|of)?\s*([^,|()]+))/i.exec(after);
      if (fm) field = scrubEdu(fm[1] || fm[2] || "");
      if (/^(engineering|technology|science)$/i.test(field)) field = "";
      cur = { degree: canon[1], field: field.slice(0, 100), school: "", start_year: "", end_year: "", score: "", pursuing: false, _txt: [l] };
      const inline = scrubEdu(l.slice(0, m.index));
      if (SCHOOL_RE.test(inline)) cur.school = inline;
      if (pendingSchool && !cur.school) { cur.school = pendingSchool; pendingSchool = ""; }
      out.push(cur);
      continue;
    }
    if (SCHOOL_RE.test(l)) {
      const sc = scrubEdu(l).replace(/,\s*$/, "");
      if (cur && !cur.school) { cur.school = sc; cur._txt.push(l); } else { pendingSchool = sc; }
      continue;
    }
    if (cur) cur._txt.push(l);
  }
  const yr = now.getUTCFullYear();
  return out.slice(0, 10).map(({ _txt, ...e }) => {
    const blob = _txt.join(" ");
    const years = (blob.match(/\b(19|20)\d{2}\b/g) || []).map(Number).filter((y) => y >= 1900 && y <= yr + 6);
    if (years.length) { e.end_year = String(Math.max(...years)); if (years.length > 1) e.start_year = String(Math.min(...years)); }
    e.pursuing = /pursuing|expected|ongoing|present|currently/i.test(blob) || (e.end_year && Number(e.end_year) > yr);
    const sm = SCORE_RE.exec(blob);
    if (sm) e.score = sm[1] ? `${sm[1]} CGPA` : sm[3] ? `${sm[3]} CGPA` : `${sm[4]}%`;
    e.school = e.school.slice(0, 120);
    return e;
  }).sort((a, b) => degreeLevel(b.degree) - degreeLevel(a.degree));
}

/** Any experience / education shape (AI output, older drafts) -> the structured entry shape, or null. */
export function normaliseExperienceEntry(e) {
  if (!e || typeof e !== "object") return null;
  const s = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const end = s(e.end || e.end_date || e.to);
  const current = !!e.current || /present|current|now/i.test(end);
  const desc = Array.isArray(e.bullets) ? e.bullets.map(s).filter(Boolean).join("\n") : s(e.description || e.summary);
  return { company: s(e.company || e.employer || e.organization), title: s(e.title || e.role || e.position), location: s(e.location),
    start: monthOf(s(e.start || e.start_date || e.from)) || s(e.start), end: current ? "" : monthOf(end) || end, current, description: desc.slice(0, 2000) };
}
export function normaliseEducationEntry(e) {
  if (!e || typeof e !== "object") return null;
  const s = (v) => (v === null || v === undefined ? "" : String(v).trim());
  const rawDeg = s(e.degree);
  const canon = DEG_CANON.find(([re]) => re.test(rawDeg));
  const y = (v) => (/\b(19|20)\d{2}\b/.exec(s(v)) || [""])[0];
  return { degree: canon ? canon[1] : rawDeg, field: s(e.field || e.branch || e.major || e.specialization), school: s(e.school || e.institution || e.college || e.university),
    start_year: y(e.start_year || e.start || e.from), end_year: y(e.end_year || e.year || e.end || e.to || e.graduation_year), score: s(e.score || e.gpa || e.cgpa || e.grade), pursuing: !!e.pursuing };
}

/** Older drafts stored experience / education as plain lines: turn them into entries for the editor. */
export function upgradeLegacyProfile(p, titles = []) {
  if (!p || typeof p !== "object") return p;
  const out = { ...p };
  if (Array.isArray(p.experience) && p.experience.some((x) => typeof x === "string")) {
    const objs = p.experience.filter((x) => x && typeof x === "object");
    out.experience = objs.length ? objs : parseExperience(p.experience.filter((x) => typeof x === "string"), titles);
  }
  if (Array.isArray(p.education) && p.education.some((x) => typeof x === "string")) {
    const objs = p.education.filter((x) => x && typeof x === "object");
    out.education = objs.length ? objs : parseEducation(p.education.filter((x) => typeof x === "string"));
  }
  return out;
}

export function draftFromText(text, now = new Date(), { titles = [] } = {}) {
  const clean = String(text || "").replace(/\r/g, "").replace(/ /g, " ");
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  const sec = splitSections(lines);
  const all = lines.join("\n");

  const name = guessName(sec.header.length ? sec.header : lines);
  const [first_name = "", ...rest] = name.split(" ");
  const email = (EMAIL_RE.exec(all) || [""])[0];
  const headerBlob = sec.header.join(" ");
  const phoneM = PHONE_RE.exec(headerBlob.replace(EMAIL_RE, " ")) || PHONE_RE.exec(all.replace(EMAIL_RE, " "));
  const phone = phoneM && phoneM[0].replace(/\D/g, "").length >= 10 ? phoneM[0].trim() : "";

  const urls = (all.match(URL_RE) || []).filter((u) => !EMAIL_RE.test(u) && /[a-z]/i.test(u));
  const norm = (u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`).replace(/[).,;]+$/, "");
  const linkedin = urls.find((u) => /linkedin\.com\//i.test(u));
  const github = urls.find((u) => /github\.com\//i.test(u));
  const website = urls.find((u) => /^(https?:\/\/|www\.)/i.test(u) && !/linkedin\.com|github\.com/i.test(u));

  const skills = [
    ...new Set(
      sec.skills
        .map((l) => l.replace(/^[^:]{1,30}:/, ""))
        .join(", ")
        .split(/[,|•·;\n\t]+/)
        .map((s) => s.replace(/^[-–*\s]+/, "").trim())
        .filter((s) => s.length > 1 && s.length <= 40),
    ),
  ].slice(0, 60);

  const education = parseEducation(sec.education, now);
  // forms ask for the degree you HAVE: the highest completed one (an M.Tech still being pursued is listed, not used)
  const done = education.find((e) => !e.pursuing && e.degree && !/^Class 1[02]$/.test(e.degree)) || education[0] || {};

  const expLines = sec.experience.slice(0, 80);
  const years = experienceYears(all) ?? yearsFromRanges(expLines, now);
  const experience = parseExperience(expLines, titles);
  const cur0 = experience.find((e) => e.current) || null;
  const role = cur0 ? { title: cur0.title, company: cur0.company } : currentRole(expLines);

  const location = (sec.header.find((l) => /,\s*[A-Za-z]+/.test(l) && !EMAIL_RE.test(l) && !/https?:|linkedin|github/i.test(l) && l.length < 60) || "").trim();

  const profile = {
    name,
    first_name,
    last_name: rest.join(" "),
    email,
    phone,
    location,
    linkedin: linkedin ? norm(linkedin) : "",
    github: github ? norm(github) : "",
    website: website ? norm(website) : "",
    summary: sec.summary.join(" ").slice(0, 1200),
    skills,
    experience,
    education,
    total_experience_years: years,
    current_title: role.title,
    current_company: role.company,
    source: "rules",
  };

  const suggested = {
    "fields.first_name": profile.first_name,
    "fields.last_name": profile.last_name,
    "fields.phone": profile.phone,
    "fields.linkedin": profile.linkedin,
    "fields.github": profile.github,
    "fields.website": profile.website,
    "fields.current_company": profile.current_company,
    "fields.current_title": profile.current_title,
    "fields.school": (done.school || "").slice(0, 120),
    "fields.degree": done.degree || "",
    "facts.education_branch": done.field || "",
    "facts.highest_degree": done.degree ? (degreeLevel(done.degree) >= 6 ? "phd" : degreeLevel(done.degree) === 5 ? "master" : degreeLevel(done.degree) === 4 ? "bachelor" : degreeLevel(done.degree) === 3 ? "diploma" : "high_school") : "",
    "facts.total_experience_years": years == null ? "" : String(years),
    "facts.graduation_year": done.end_year || "",
  };
  profile.suggested_answers = Object.fromEntries(Object.entries(suggested).filter(([, v]) => v !== "" && v != null && v !== "-Infinity"));
  return profile;
}

const AI_KEYS = { gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };

/** Optional AI enrichment. Returns the draft unchanged unless configured. */
export async function maybeEnrichWithAi(draft, text) {
  const provider = String(process.env.AA_RESUME_AI || "").trim().toLowerCase();
  const apiKey = provider && process.env[AI_KEYS[provider]];
  if (!apiKey) return draft;
  try {
    const { extractStructuredResume } = await import("../aiClient.js");
    const s = await extractStructuredResume({ resumeText: text, apiKey, provider });
    const out = { ...draft, source: "rules+ai" };
    if (!out.name && s.name) out.name = s.name;
    if (!out.email && s.contact?.email) out.email = s.contact.email;
    if (!out.phone && s.contact?.phone) out.phone = s.contact.phone;
    if (!out.location && s.contact?.location) out.location = s.contact.location;
    if (!out.skills.length && s.skills.length) out.skills = s.skills.flat().map(String).slice(0, 60);
    const ex = Array.isArray(s.experience) ? s.experience.map(normaliseExperienceEntry).filter((e) => e && (e.company || e.title)) : [];
    const ed = Array.isArray(s.education) ? s.education.map(normaliseEducationEntry).filter((e) => e && (e.degree || e.school)) : [];
    // the AI wins only when it found at least as many entries as the rules did
    if (ex.length && ex.length >= (out.experience || []).length) out.experience = ex;
    if (ed.length && ed.length >= (out.education || []).length) out.education = ed.sort((a, b) => degreeLevel(b.degree) - degreeLevel(a.degree));
    return out;
  } catch (e) {
    console.warn("[autoapply/resume] AI enrichment skipped:", (e && e.message) || String(e));
    return draft;
  }
}
