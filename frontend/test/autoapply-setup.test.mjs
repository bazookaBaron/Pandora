/**
 * Setup form schema + validation (lib/autoapply/setupOptions.js), shared by the Setup page and the API.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  QUESTIONS, checkAnswer, validateSetupAnswers, validatePrefsInput, validateProfileDraft, normalisePhone, scoreLevel, SCHEMA_BY_KEY,
  splitPhone, PHONE_CODES, PHONE_RE, missingRequired, closestOption, DEGREES, CURRENT_TITLE_OPTIONS, splitOptionalErrors,
} from "../lib/autoapply/setupOptions.js";
import { validateAnswer } from "../lib/autoapply/questions.js";

const Q = (k) => SCHEMA_BY_KEY.get(k);
const TODAY = new Date("2026-11-24T00:00:00Z");

test("setup: keys the worker reads are all asked (profile_build.py)", () => {
  const keys = new Set(QUESTIONS.map((q) => q.key));
  for (const k of ["fields.first_name", "fields.last_name", "fields.phone", "fields.linkedin", "fields.github", "fields.current_company",
    "fields.current_title", "fields.address_line1", "fields.city", "fields.state", "fields.postal_code", "fields.country", "fields.school",
    "fields.degree", "facts.date_of_birth", "facts.notice_period_days", "facts.current_ctc_lpa", "facts.expected_ctc_lpa",
    "facts.total_experience_years", "facts.work_authorized_in", "facts.needs_sponsorship", "facts.willing_to_relocate",
    "facts.currently_employed", "facts.highest_degree", "facts.graduation_year", "facts.gender", "facts.ethnicity", "facts.disability",
    "facts.veteran", "facts.how_did_you_hear", "facts.earliest_start_days"]) assert.ok(keys.has(k), k);
  // what a person may not have (links, address, DOB ...) is optional so setup never dead-ends; everything the gate needs stays required
  assert.deepEqual(QUESTIONS.filter((q) => !q.required && !q.requiredIf).map((q) => q.key).sort(),
    ["facts.date_of_birth", "facts.disciplinary_action", "facts.education_branch", "facts.has_linkedin", "facts.last_bonus_lpa", "facts.serving_notice", "fields.address_line1", "fields.github", "fields.postal_code", "fields.preferred_name", "fields.website"]);
  for (const q of QUESTIONS.filter((x) => x.gate)) assert.ok(q.required || q.requiredIf, q.key);
});

test("setup: phone is a listed country code + digits; India keeps +91 98765 43210", () => {
  for (const raw of ["9876543210", "+91 98765-43210", "09876543210", "919876543210", "+91 9876543210"]) assert.equal(normalisePhone(raw), "+91 98765 43210", raw);
  assert.equal(normalisePhone("+1 (415) 555-0100"), "+1 4155550100");
  assert.equal(normalisePhone("+44 07911 123456"), "+44 7911123456");
  assert.equal(normalisePhone("+971 50 123 4567"), "+971 501234567");
  for (const raw of ["12345", "5876543210", "+44 123", "+999 1234567890", "+91 5876543210"]) assert.equal(checkAnswer(Q("fields.phone"), raw).ok, false, raw);
  assert.deepEqual(splitPhone("+91 98765 43210"), { cc: "91", digits: "9876543210" });
  assert.deepEqual(splitPhone("+44 7911123456"), { cc: "44", digits: "7911123456" });
});

test("setup: urls, pin, names, dates", () => {
  assert.equal(checkAnswer(Q("fields.linkedin"), "https://www.linkedin.com/in/asha-rao").ok, true);
  assert.equal(checkAnswer(Q("fields.linkedin"), "linkedin.com/asha").ok, false);
  assert.equal(checkAnswer(Q("fields.linkedin"), "javascript:alert(1)").ok, false);
  assert.equal(checkAnswer(Q("fields.github"), "https://github.com/asha").ok, true);
  // forgivable URL forms are fixed up instead of rejected
  assert.deepEqual(checkAnswer(Q("fields.github"), "http://github.com/asha"), { ok: true, value: "https://github.com/asha" });
  assert.deepEqual(checkAnswer(Q("fields.github"), "github.com/asha/"), { ok: true, value: "https://github.com/asha/" });
  assert.equal(checkAnswer(Q("fields.linkedin"), "linkedin.com/in/asha-rao?trk=x").value, "https://linkedin.com/in/asha-rao");
  assert.equal(checkAnswer(Q("fields.github"), "ftp://github.com/asha").ok, false);
  assert.equal(checkAnswer(Q("fields.postal_code"), "560001").ok, true);
  assert.equal(checkAnswer(Q("fields.postal_code"), "05600").ok, false);
  assert.equal(checkAnswer(Q("fields.first_name"), "Débo Priyo").ok, true);
  assert.equal(checkAnswer(Q("fields.first_name"), "<script>").ok, false);
  assert.equal(checkAnswer(Q("fields.address_line1"), "12 MG Road <b>").ok, false);
  assert.equal(checkAnswer(Q("fields.address_line1"), "x".repeat(151)).ok, false);
  const dob = Q("facts.date_of_birth");
  assert.deepEqual(checkAnswer(dob, "1999-02-14", { today: TODAY }), { ok: true, value: "1999-02-14" });
  assert.equal(checkAnswer(dob, "1999-02-30", { today: TODAY }).ok, false);
  assert.equal(checkAnswer(dob, "2015-01-01", { today: TODAY }).ok, false); // under 16
});

test("setup: selects / multiselects take value or label, return the canonical value", () => {
  assert.deepEqual(checkAnswer(Q("facts.notice_period_days"), "30"), { ok: true, value: "30" });
  assert.deepEqual(checkAnswer(Q("facts.notice_period_days"), "30 days (1 month)"), { ok: true, value: "30" });
  assert.equal(checkAnswer(Q("facts.notice_period_days"), "1 month-ish").ok, false);
  assert.deepEqual(checkAnswer(Q("facts.how_did_you_hear"), "linkedin"), { ok: true, value: "LinkedIn" });
  assert.deepEqual(checkAnswer(Q("facts.languages"), "english, Hindi"), { ok: true, value: "English, Hindi" });
  assert.equal(checkAnswer(Q("facts.languages"), "English, Klingon").ok, false);
  assert.deepEqual(validateAnswer("facts.work_authorized_in", ["IN", "us"]), { ok: true, value: "IN,US" });
  assert.equal(checkAnswer(Q("facts.current_ctc_lpa"), "12").value, "12");
});

test("setup: whole form -> required + requiredIf", () => {
  const { errors } = validateSetupAnswers({ "facts.currently_employed": "no" });
  assert.equal(errors["fields.first_name"], "Required.");
  assert.equal(errors["fields.current_company"], undefined); // only when employed
  assert.equal(errors["fields.website"], undefined);
  assert.equal(validateSetupAnswers({ "facts.currently_employed": "yes" }).errors["fields.current_company"], "Required.");
});

test("setup: prefs -> curated titles (max 5), listed locations, three match levels", () => {
  const ok = validatePrefsInput({ titles: ["backend engineer"], locations: ["bengaluru", "Pan India"], min_score: 30 });
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.prefs.titles, ["Backend Engineer"]);
  assert.deepEqual(ok.prefs.locations, ["Bengaluru", "Pan India"]);
  assert.ok(validatePrefsInput({ titles: [], locations: ["Remote"] }).errors.titles);
  assert.ok(validatePrefsInput({ titles: ["Chief Vibes Officer"], locations: ["Remote"] }).errors.titles);
  assert.ok(validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Atlantis"] }).errors.locations);
  const six = ["Software Engineer", "Backend Engineer", "Frontend Engineer", "Data Engineer", "DevOps Engineer", "Cloud Engineer"];
  assert.ok(validatePrefsInput({ titles: six, locations: ["Remote"] }).errors.titles);
  assert.ok(validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Remote"], min_score: 60 }).errors.min_score);
  assert.equal(validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Remote"] }).prefs.min_score, 20);
  // saved prefs without a level (null) or with an old slider value sent back unchanged: Balanced / nearest level
  assert.equal(validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Remote"], min_score: null }).prefs.min_score, 20);
  const legacy = validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Remote"], min_score: 45 }, { saved: { min_score: 45 } });
  assert.deepEqual(legacy.errors, {});
  assert.equal(legacy.prefs.min_score, 30);
  assert.ok(validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Remote"], min_score: 45 }, { saved: { min_score: 20 } }).errors.min_score);
  assert.deepEqual([scoreLevel(0), scoreLevel(15), scoreLevel(60)], [0, 20, 30]);
});

test("setup: resume draft needs title + company per job and (strict) a skill", () => {
  assert.deepEqual(validateProfileDraft({ first_name: "A" }), {});
  const e = validateProfileDraft({ experience: [{ title: "SDE", company: "" }], skills: [] }, { strict: true });
  assert.ok(e["experience.0.company"] && e.skills);
  assert.deepEqual(validateProfileDraft({ experience: [{ title: "SDE", company: "Acme" }], skills: ["Go"] }, { strict: true }), {});
});

// ── input improvements: Other values, 150+ LPA, prefs whitelist, resume draft ──
import { sanitizeProfileDraft, normaliseMonth, CURRENT_CTC, EXPECTED_CTC, parseNumber, snapNumber, softWarnings, maskPhoneDigits, optionsOf } from "../lib/autoapply/setupOptions.js";

test("setup: typed Other values are accepted for allowOther dropdowns under validation", () => {
  assert.deepEqual(checkAnswer(Q("fields.city"), "Tumakuru"), { ok: true, value: "Tumakuru" });
  assert.deepEqual(checkAnswer(Q("fields.city"), "bengaluru"), { ok: true, value: "Bengaluru" });
  assert.equal(checkAnswer(Q("fields.city"), "<b>x</b>").ok, false);
  assert.equal(checkAnswer(Q("fields.city"), "City123!!").ok, false);
  // degree and current title: free text with suggestions (a typed suggestion keeps the list's casing)
  assert.deepEqual(checkAnswer(Q("fields.degree"), "B.Voc (Animation)"), { ok: true, value: "B.Voc (Animation)" });
  assert.deepEqual(checkAnswer(Q("fields.degree"), "other"), { ok: true, value: "Other" });
  assert.equal(checkAnswer(Q("fields.degree"), "B<x>").ok, false);
  // branch: dropdown with a typed Other; how-heard: dropdown only
  assert.equal(checkAnswer(Q("facts.education_branch"), "Marine Engineering").ok, true);
  assert.equal(checkAnswer(Q("facts.education_branch"), "<x>").ok, false);
  assert.equal(checkAnswer(Q("facts.how_did_you_hear"), "College placement cell").ok, false);
  assert.deepEqual(checkAnswer(Q("fields.current_title"), "Founding Engineer"), { ok: true, value: "Founding Engineer" });
  assert.equal(checkAnswer(Q("fields.current_title"), "X").ok, false);
  assert.equal(checkAnswer(Q("fields.current_title"), "Dev <b>").ok, false);
  assert.deepEqual(checkAnswer(Q("fields.current_title"), "backend engineer"), { ok: true, value: "Backend Engineer" });
  // dropdowns without Other stay strict
  assert.equal(checkAnswer(Q("facts.notice_period_days"), "Whenever").ok, false);
  assert.equal(checkAnswer(Q("facts.gender"), "Whenever").ok, false);
  // free-text typeaheads keep their character rules
  assert.equal(checkAnswer(Q("fields.school"), "Government College, Pune").ok, true);
  assert.equal(checkAnswer(Q("fields.school"), "College <script>").ok, false);
  assert.equal(checkAnswer(Q("fields.current_company"), "AT&T Inc.").ok, true);
  assert.equal(checkAnswer(Q("fields.current_company"), "Acme @@@").ok, false);
});

test("setup: CTC is a typed LPA figure; legacy 150+ (200) still validates", () => {
  for (const list of [CURRENT_CTC, EXPECTED_CTC]) assert.ok(list.some((o) => o.label.endsWith("150+ LPA")), "legacy list kept for suggestions");
  assert.deepEqual(checkAnswer(Q("facts.expected_ctc_lpa"), "200"), { ok: true, value: "200" });
  assert.deepEqual(checkAnswer(Q("facts.expected_ctc_lpa"), "151"), { ok: true, value: "151" });
  assert.deepEqual(checkAnswer(Q("facts.expected_ctc_lpa"), "₹150+ LPA"), { ok: true, value: "200" });
  assert.equal(checkAnswer(Q("facts.expected_ctc_lpa"), "lots").message, "Enter CTC in lakhs (e.g. 12.5) or full rupees (e.g. 12,50,000).");
  assert.equal(checkAnswer(Q("facts.expected_ctc_lpa"), "501").message, "That looks too high. Check the unit.");
  assert.equal(checkAnswer(Q("facts.current_ctc_lpa"), "12.555").ok, false, "2 decimals at most");
});

test("setup: typed numbers parse units and return a canonical plain number", () => {
  const yrs = Q("facts.total_experience_years");
  assert.deepEqual(checkAnswer(yrs, "4.5"), { ok: true, value: "4.5" });
  assert.deepEqual(checkAnswer(yrs, "4.50"), { ok: true, value: "4.5" });
  assert.equal(checkAnswer(yrs, "51").ok, false);
  assert.equal(checkAnswer(yrs, "51").message, "Enter years between 0 and 50 (e.g. 4.5).");
  assert.equal(checkAnswer(yrs, "4.55").ok, false);
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "25,49,000"), { ok: true, value: "25.49" });
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "₹1.2 cr"), { ok: true, value: "120" });
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "80k"), { ok: true, value: "0.8" });
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "12.5 LPA"), { ok: true, value: "12.5" });
  assert.deepEqual(checkAnswer(Q("facts.notice_period_days"), "2 months"), { ok: true, value: "60" });
  assert.equal(checkAnswer(Q("facts.notice_period_days"), "200 days").ok, false);
  assert.equal(checkAnswer(Q("facts.notice_period_days"), "200 days").message, "Enter days between 0 and 180.");
  assert.equal(checkAnswer(Q("facts.notice_period_days"), "15.5").ok, false, "whole days");
  assert.equal(parseNumber("₹ 12,50,000", "lpa"), 12.5);
  assert.equal(parseNumber("6 months", "years"), 0.5);
  assert.equal(parseNumber("abc", "days"), null);
});

test("setup: relevant experience cannot exceed total; expected < current CTC only warns", () => {
  const { errors } = validateSetupAnswers({ "facts.total_experience_years": "3", "facts.relevant_experience_years": "4" });
  assert.equal(errors["facts.relevant_experience_years"], "Can't exceed total experience (3).");
  assert.equal(validateSetupAnswers({ "facts.total_experience_years": "4.5", "facts.relevant_experience_years": "4.5" }).errors["facts.relevant_experience_years"], undefined);
  assert.equal(validateSetupAnswers({ "facts.relevant_experience_years": "4" }).errors["facts.relevant_experience_years"], undefined, "total unknown");
  const v = { "facts.current_ctc_lpa": "20", "facts.expected_ctc_lpa": "15" };
  assert.ok(softWarnings(v)["facts.expected_ctc_lpa"]);
  assert.equal(validateSetupAnswers(v).errors["facts.expected_ctc_lpa"], undefined, "never blocks");
});

test("setup: legacy saved values still validate and convert (never block)", () => {
  assert.deepEqual(checkAnswer(Q("facts.total_experience_years"), "Fresher (0)"), { ok: true, value: "0" });
  assert.deepEqual(checkAnswer(Q("facts.total_experience_years"), "30+ years"), { ok: true, value: "30" });
  assert.deepEqual(checkAnswer(Q("facts.total_experience_years"), "4"), { ok: true, value: "4" });
  assert.deepEqual(checkAnswer(Q("facts.notice_period_days"), "120"), { ok: true, value: "120" });
  assert.deepEqual(checkAnswer(Q("facts.notice_period_days"), "Immediate joiner (0 days)"), { ok: true, value: "0" });
  assert.deepEqual(checkAnswer(Q("facts.earliest_start_days"), "Within 1 week"), { ok: true, value: "7" });
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "200"), { ok: true, value: "200" });
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "2549000"), { ok: true, value: "25.49" });
  assert.deepEqual(checkAnswer(Q("facts.current_ctc_lpa"), "Fresher / no current salary"), { ok: true, value: "0" });
  assert.deepEqual(checkAnswer(Q("fields.current_title"), "Software Engineer 2"), { ok: true, value: "Software Engineer 2" });
  // the old dropdown helpers stay for suggestions
  assert.equal(snapNumber(CURRENT_CTC, "25 LPA", true).value, "25");
  assert.equal(closestOption(CURRENT_TITLE_OPTIONS, "Software Engineer 2")?.value, "Software Engineer II");
});

test("setup: mobile / PIN / URL messages and clean-ups", () => {
  assert.equal(checkAnswer(Q("fields.phone"), "12345").message, "Enter a 10-digit mobile starting 6–9.");
  assert.equal(checkAnswer(Q("fields.phone"), "+44 123").message, "Enter a 10-digit mobile starting 7 (no leading 0).");
  assert.equal(maskPhoneDigits("91", "9876543210"), "98765 43210");
  assert.equal(checkAnswer(Q("fields.postal_code"), "012345").message, "6 digits, not starting with 0.");
  assert.equal(checkAnswer(Q("fields.website"), "example.com/me?utm_source=x&id=2").value, "https://example.com/me?id=2");
  assert.equal(checkAnswer(Q("fields.github"), "github.com/asha?fbclid=1").value, "https://github.com/asha");
  assert.equal(checkAnswer(Q("fields.linkedin"), "linkedin.com/asha").message, "Use https://www.linkedin.com/in/your-name");
  const years = optionsOf(Q("facts.graduation_year")).map((o) => Number(o.value));
  assert.equal(Math.min(...years), 1900);
  assert.equal(Math.max(...years), new Date().getFullYear() + 4);
});

test("styles: a setup / wallet class is defined in one stylesheet only (Vite CSS is global)", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".css")) files.push(p); } };
  walk(fileURLToPath(new URL("../src/", import.meta.url)));
  assert.ok(files.length > 0);
  for (const cls of ["aa-compact", "aa-form-grid", "aa-pack-row"]) {
    const re = new RegExp(`(^|[\\s,}])\\.${cls}\\s*\\{`, "m");
    const defining = files.filter((f) => re.test(readFileSync(f, "utf8")));
    assert.ok(defining.length <= 1, `.${cls} defined in ${defining.join(", ")}`);
  }
  assert.ok(!files.some((f) => /\.aa-compact\s*\{/.test(readFileSync(f, "utf8"))), ".aa-compact is retired");
});

test("prefs: the retired match slider is accepted from old clients / saves and never kept", () => {
  const base = { titles: ["Software Engineer"], locations: ["Pune"] };
  for (const r of [validatePrefsInput({ ...base, match_level: "high" }), validatePrefsInput(base, { saved: { match_level: "???" } })]) {
    assert.deepEqual(r.errors, {});
    assert.equal("match_level" in r.prefs, false);
  }
});

test("setup: required answers of the groups a save touches", () => {
  assert.deepEqual(missingRequired(["fields.city"], { "fields.city": "Pune" }), { "fields.phone": "Required.", "fields.state": "Required.", "fields.country": "Required." });
  assert.deepEqual(missingRequired(["facts.total_experience_years"], { "facts.total_experience_years": "3" }), {}, "the Role step saves it alone");
  assert.deepEqual(Object.keys(missingRequired(["facts.currently_employed"], { "facts.currently_employed": "no" })).includes("fields.current_company"), false);
  // labels carry no "(optional)" / "(default answer)" clutter
  assert.ok(QUESTIONS.every((q) => !/\((optional|default answer)\)/i.test(q.label)), "clean labels");
});

test("setup: resume values map to the closest dropdown option", () => {
  assert.equal(closestOption(CURRENT_TITLE_OPTIONS, "Senior Backend Engineer II").value, "Backend Engineer");
  assert.equal(closestOption(DEGREES.map((d) => ({ value: d, label: d })), "MBA").value, "MBA / PGDM");
  assert.equal(closestOption(DEGREES.map((d) => ({ value: d, label: d })), "Underwater basket weaving"), null);
});

test("prefs: unknown keys rejected unless already saved; whitelist output", () => {
  const base = { titles: ["Software Engineer"], locations: ["Pune"], min_score: 20 };
  const r = validatePrefsInput({ ...base, evil: { $ne: 1 }, admin: true });
  assert.equal(r.errors.evil, "Unknown setting.");
  assert.equal(r.errors.admin, "Unknown setting.");
  const saved = validatePrefsInput({ ...base, legacy_key: 1 }, { saved: { legacy_key: 2 } });
  assert.equal(saved.errors.legacy_key, undefined);
  assert.equal("legacy_key" in saved.prefs, false, "dropped quietly");
  assert.deepEqual(Object.keys(validatePrefsInput({ ...base, blocked_companies: ["X"], current_employer: "Y" }).prefs).sort(), ["blocked_companies", "current_employer", "locations", "min_score", "titles"]);
});

test("resume draft: month/year dates, end >= start, Present, degree, year, skills, languages, unknown keys, < > stripped", () => {
  const today = new Date("2026-11-24T00:00:00Z");
  const ok = sanitizeProfileDraft({
    skills: ["Python", "Rust"], languages: ["English", "Hindi"],
    experience: [{ title: "Dev <b>", company: "Acme", start: "Aug 2022", end: "Present" }, { title: "Intern", company: "Beta", start: "2021-06", end: "2021-12" }],
    education: [{ school: "IIT Bombay", degree: "B.Tech / B.E.", end_year: "2022" }],
  }, { strict: true, today });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.profile.experience[0].start, "2022-08");
  assert.equal(ok.profile.experience[0].end, "Present");
  assert.equal(ok.profile.experience[0].title, "Dev b", "angle brackets stripped");
  assert.equal(normaliseMonth("March 2020"), "2020-03");
  assert.equal(normaliseMonth("13/2020"), null);
  const bad = validateProfileDraft({
    foo: "x", skills: ["x".repeat(61)], languages: ["Klingon 123"],
    experience: [{ title: "A", company: "B", start: "2023-05", end: "2022-01" }, { title: "A", company: "B", start: "someday" }, { title: "A", company: "B", start: "2090-01" }],
    education: [{ degree: "x", end_year: "1850" }, { degree: "MBA / PGDM", start_year: "2022", end_year: "2020" }],
  }, { today });
  assert.ok(bad.foo && bad.skills && bad.languages);
  assert.ok(bad["experience.0.end"], "end before start");
  assert.ok(bad["experience.1.start"], "not a date");
  assert.ok(bad["experience.2.start"], "future start");
  assert.ok(bad["education.0.degree"] && bad["education.0.end_year"]);
  assert.ok(bad["education.1.end_year"], "end year before start year");
  assert.ok(validateProfileDraft({ skills: [] }, { strict: true }).skills);
  assert.ok(validateProfileDraft({ education: "x" }).education);
});

test("setup: a freshly parsed resume passes the strict review check as-is", async () => {
  const { draftFromText } = await import("../lib/autoapply/resumeParse.js");
  const d = draftFromText("Priya Sharma\npriya@example.com\nSKILLS\nJava, Go\nEXPERIENCE\nSDE, Acme 2020 - 2024\nEDUCATION\nB.Tech, Some University 2016 - 2020");
  assert.ok(d.suggested_answers, "parser hint is present");
  assert.deepEqual(validateProfileDraft(d, { strict: true }), {});
  assert.equal(sanitizeProfileDraft(d, { strict: true }).profile.suggested_answers, undefined, "the hint is never stored");
});

test("setup: a long resume is trimmed to the limits instead of blocking", () => {
  const d = { skills: ["Go"], experience: Array.from({ length: 45 }, (_, i) => `line ${i}`), education: Array.from({ length: 12 }, (_, i) => `edu ${i}`) };
  assert.deepEqual(validateProfileDraft(d, { strict: true }), {});
  const { profile } = sanitizeProfileDraft(d, { strict: true });
  assert.equal(profile.experience.length, 30);
  assert.equal(profile.education.length, 10);
  // structured entries are still checked
  assert.ok(validateProfileDraft({ skills: ["Go"], experience: Array.from({ length: 31 }, () => ({ title: "A", company: "B" })) }, { strict: true }).experience);
});

test("setup: '-' / n/a for something the user does not have never blocks an optional answer", () => {
  for (const raw of ["-", "n/a", "N/A", "none", "—"]) assert.deepEqual(checkAnswer(Q("fields.github"), raw), { ok: true, value: "" }, raw);
  const { errors } = validateSetupAnswers({ "fields.github": "-", "fields.linkedin": "NA", "fields.address_line1": "-" });
  assert.equal(errors["fields.github"], undefined);
  assert.equal(errors["fields.linkedin"], undefined);
  assert.equal(errors["fields.address_line1"], undefined);
  assert.equal(errors["fields.first_name"], "Required.");
  assert.equal(validateSetupAnswers({ "fields.first_name": "-" }).errors["fields.first_name"], "Required.");
});

test("setup: LinkedIn is required unless the user says they have none", () => {
  const base = { "facts.has_linkedin": "yes" };
  assert.equal(validateSetupAnswers(base).errors["fields.linkedin"], "Paste your LinkedIn URL, or choose No above.");
  assert.equal(validateSetupAnswers({ "facts.has_linkedin": "no" }).errors["fields.linkedin"], undefined);
  assert.equal(validateSetupAnswers({ ...base, "fields.linkedin": "linkedin.com/in/asha-rao" }).errors["fields.linkedin"], undefined);
  // an older user who never answered the new question is not blocked on load
  assert.equal(validateSetupAnswers({}).errors["fields.linkedin"], undefined);
  assert.equal(missingRequired(["facts.has_linkedin"], base)["fields.linkedin"], "Paste your LinkedIn URL, or choose No above.");
  assert.equal(missingRequired(["facts.has_linkedin"], { "facts.has_linkedin": "no" })["fields.linkedin"], undefined);
  assert.equal(Q("facts.has_linkedin").default, "yes");
});

test("setup: worker facts for screening questions have safe defaults (disciplinary No, bonus 0)", () => {
  assert.equal(Q("facts.disciplinary_action").default, "no");
  assert.equal(Q("facts.disciplinary_action").type, "yesno");
  assert.equal(Q("facts.last_bonus_lpa").default, "0");
  assert.deepEqual(checkAnswer(Q("facts.last_bonus_lpa"), "0"), { ok: true, value: "0" });
  // older free text converts instead of being rejected
  assert.deepEqual(checkAnswer(Q("facts.last_bonus_lpa"), "200000"), { ok: true, value: "2" });
  assert.deepEqual(checkAnswer(Q("facts.last_bonus_lpa"), "2.1 LPA"), { ok: true, value: "2.1" });
});

test("setup: a bad optional answer never blocks Continue; a bad required one does", () => {
  const values = { "facts.has_linkedin": "no" };
  const { blocking, cleared } = splitOptionalErrors({ "fields.website": "A full https:// link.", "fields.linkedin": "Use https://www.linkedin.com/in/your-name", "fields.first_name": "Required." }, values);
  assert.deepEqual(Object.keys(blocking), ["fields.first_name"]);
  assert.deepEqual(cleared.map((c) => c.key).sort(), ["fields.linkedin", "fields.website"]);
  assert.equal(cleared.find((c) => c.key === "fields.website").label, "Website");
  // LinkedIn while the user says they have one: required, so it blocks
  assert.deepEqual(Object.keys(splitOptionalErrors({ "fields.linkedin": "x" }, { "facts.has_linkedin": "yes" }).blocking), ["fields.linkedin"]);
});

test("setup: a mobile of any country is accepted; the strict countries stay strict", () => {
  for (const [raw, want] of [["+33 6 12 34 56 78", "+33 612345678"], ["0033 612345678", "+33 612345678"], ["+34 612 345 678", "+34 612345678"],
    ["+46 070-123 45 67", "+46 701234567"], ["+39 0612345678", "+39 0612345678"], ["+971 501234567", "+971 501234567"], ["+977 9812345678", "+977 9812345678"],
    ["0091 9876543210", "+91 98765 43210"], ["+254 712345678", "+254 712345678"], ["+55 11 91234-5678", "+55 11912345678"]]) {
    assert.equal(normalisePhone(raw), want, raw);
    assert.equal(normalisePhone(want), want);
    assert.match(want, PHONE_RE);
    assert.equal(checkAnswer(Q("fields.phone"), raw).value, want);
  }
  for (const raw of ["+91 5876543210", "+44 123", "+999 1234567890", "+33 12", "+33 1234567890123456", "12345"]) assert.equal(normalisePhone(raw), null, raw);
  assert.deepEqual(splitPhone("+33 612345678"), { cc: "33", digits: "612345678" });
  const codes = PHONE_CODES.map((c) => c.cc);
  assert.equal(new Set(codes).size, codes.length);
  for (const a of codes) assert.ok(!codes.some((b) => b !== a && b.startsWith(a)), a);
});

test("setup: a city typed in the onboarding stays valid when the preferences are saved again", () => {
  const saved = { apply_country: "IN", locations: ["Haldia Town"] };
  const again = validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Haldia Town"], apply_country: "IN" }, { saved });
  assert.ok(!again.errors.locations, JSON.stringify(again.errors));
  assert.ok(validatePrefsInput({ titles: ["Backend Engineer"], locations: ["Atlantis"], apply_country: "IN" }, { saved }).errors.locations);
});
