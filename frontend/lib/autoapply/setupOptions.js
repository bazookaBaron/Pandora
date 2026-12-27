/**
 * AutoApply setup form: the question schema, the dropdown option lists and the validation rules.
 * Pure (no Node or browser APIs): the API (lib/autoapply/questions.js, routes/autoapply.js) and the Setup page
 * (src/pages/autoapply/SetupPage.jsx) import the same file, so the client and the server check answers identically.
 *
 * Question shape:
 *   { key, label, group, type: 'select'|'multiselect'|'yesno'|'number'|'date'|'text', options?: [{value,label}],
 *     required, gate?, help?, default?, min?, max?, maxItems?, pattern?, patternMsg?, requiredIf? }
 *   gate: true  -> also checked by the profile gate (profileGate.js, mirrors cloud_hunter/saas/profile_gate.py).
 *                  The gate set is unchanged; `required` alone only means "the setup form needs it".
 *   requiredIf  -> { key, equals }: required only while another answer has that value.
 * Keys are the ones cloud_hunter/saas/worker/profile_build.py reads (fields.* -> answers.json fields,
 * facts.* -> rules / salary / ai_facts). Values stay in the shapes it parses: numbers as plain numbers (days,
 * years, LPA), yes/no as 'yes'/'no', dates as YYYY-MM-DD, country codes comma separated.
 */
import { ROLE_SUGGESTIONS } from "../../src/lib/roleSuggestions.js";
import { BRANCHES_ALL, COMPANIES_ALL, DEGREES_ALL, INDIAN_CITIES_ALL, SCHOOLS_ALL, SKILLS_ALL } from "./setupData.js";
import BRANCHES_DATA from "./data/branches.json" with { type: "json" };
import LANGUAGES_DATA from "./data/languages.json" with { type: "json" };
import { ANYWHERE_LABEL, APPLY_COUNTRIES, APPLY_COUNTRY_LABELS, DEFAULT_COUNTRY, EU_CITIES, EU_COUNTRY_OPTIONS, US_METROS, US_STATE_OPTIONS, market } from "./applyCountry.js";
// union keeping first spelling (case-insensitive)
const mergeNames = (...lists) => { const seen = new Set(); return lists.flat().filter((x) => { if (typeof x !== "string" || !x.trim()) return false; const k = x.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };

const o = (value, label = value) => ({ value: String(value), label: String(label) });
const opts = (list) => list.map((x) => (Array.isArray(x) ? o(x[0], x[1]) : o(x)));

// ── option lists ──────────────────────────────────────────────────────────
export const YES_NO = opts([["yes", "Yes"], ["no", "No"]]);

export const INDIAN_CITIES = INDIAN_CITIES_ALL;
// "Pan India" (shown as Anywhere in India) is in the matcher's ANYWHERE set (cloud_hunter/saas/matching.py).
export const ANYWHERE_IN_INDIA = "Pan India";
// The Location picker shows states (plus Anywhere / Remote); city values from older saves stay valid on the server.
// The matchers expand a state to its cities (supplyMatch.js expandLocations, cloud_hunter saas/matching.py).
// (built below, after INDIAN_STATES)
export const MAX_LOCATIONS = 10;
export const MAX_TITLES = 5;
export const TITLE_OPTIONS = ROLE_SUGGESTIONS.map((t) => o(t));
// current (or last) job title: the role list plus the early-career titles it leaves out
export const CURRENT_TITLE_OPTIONS = [...TITLE_OPTIONS, ...["Intern", "Trainee", "Graduate Engineer Trainee", "Associate", "Analyst", "Consultant",
  "Software Engineer I", "Software Engineer II", "Software Engineer III", "Associate Software Engineer", "Associate Engineer",
  "Member of Technical Staff", "Senior Member of Technical Staff", "Lead Member of Technical Staff", "Staff Engineer",
  "Senior Staff Engineer", "Principal Engineer", "Platform Engineer", "Systems Engineer", "Cyber Security Engineer", "ServiceNow Developer"]
  .filter((t) => !ROLE_SUGGESTIONS.some((r) => r.toLowerCase() === t.toLowerCase())).map((t) => o(t))];

export const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
  "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
  "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
];
export const LOCATION_UI_OPTIONS = [
  o(ANYWHERE_IN_INDIA, "Anywhere in India"),
  o("Remote", "Remote"),
  ...INDIAN_STATES.map((st) => o(st)),
];
// The picker per apply country (US / IN / EU, lib/autoapply/applyCountry.js): a US user picks US metros / states,
// a Europe user European countries / cities. The engine only applies to jobs of the user's own country.
export const US_LOCATION_UI_OPTIONS = [
  o(ANYWHERE_LABEL.US, "Anywhere in US"),
  o("Remote", "Remote"),
  ...US_METROS.map((c) => o(c)),
  ...US_STATE_OPTIONS.map((st) => o(st)),
];
export const EU_LOCATION_UI_OPTIONS = [
  o(ANYWHERE_LABEL.EU, "Anywhere in Europe"),
  o("Remote", "Remote"),
  ...EU_COUNTRY_OPTIONS.map((c) => o(c)),
  ...EU_CITIES.map((c) => o(c)),
];
const LOCATION_UI_BY_COUNTRY = { IN: LOCATION_UI_OPTIONS, US: US_LOCATION_UI_OPTIONS, EU: EU_LOCATION_UI_OPTIONS };
/** The Location picker's options for an apply country (unknown -> India's). */
export const locationUiOptions = (country) => LOCATION_UI_BY_COUNTRY[market(country) || DEFAULT_COUNTRY];
/** The 'Anywhere in <country>' value for an apply country. */
export const anywhereFor = (country) => ANYWHERE_LABEL[market(country) || DEFAULT_COUNTRY];
export const APPLY_COUNTRY_OPTIONS = APPLY_COUNTRIES.map((c) => o(c, APPLY_COUNTRY_LABELS[c]));
const uniqueOptions = (list) => { const seen = new Set(); return list.filter((x) => { const k = x.value.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }); };
export const LOCATION_OPTIONS = uniqueOptions([
  ...LOCATION_UI_OPTIONS,
  ...INDIAN_CITIES.filter((c) => !INDIAN_STATES.some((st) => st.toLowerCase() === String(c).toLowerCase())).map((c) => o(c)),
  ...US_LOCATION_UI_OPTIONS,
  ...EU_LOCATION_UI_OPTIONS,
]);
export const COUNTRIES = ["India", "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Argentina", "Armenia", "Australia", "Austria",
  "Azerbaijan", "Bahamas", "Bahrain", "Bangladesh", "Barbados", "Belarus", "Belgium", "Belize", "Benin", "Bhutan", "Bolivia",
  "Bosnia and Herzegovina", "Botswana", "Brazil", "Brunei", "Bulgaria", "Burkina Faso", "Burundi", "Cambodia", "Cameroon", "Canada",
  "Cape Verde", "Central African Republic", "Chad", "Chile", "China", "Colombia", "Comoros", "Congo", "Costa Rica", "Croatia", "Cuba",
  "Cyprus", "Czech Republic", "Democratic Republic of the Congo", "Denmark", "Djibouti", "Dominican Republic", "Ecuador", "Egypt",
  "El Salvador", "Estonia", "Eswatini", "Ethiopia", "Fiji", "Finland", "France", "Gabon", "Gambia", "Georgia", "Germany", "Ghana",
  "Greece", "Guatemala", "Guinea", "Guyana", "Haiti", "Honduras", "Hong Kong", "Hungary", "Iceland", "Indonesia", "Iran", "Iraq",
  "Ireland", "Israel", "Italy", "Ivory Coast", "Jamaica", "Japan", "Jordan", "Kazakhstan", "Kenya", "Kuwait", "Kyrgyzstan", "Laos",
  "Latvia", "Lebanon", "Lesotho", "Liberia", "Libya", "Liechtenstein", "Lithuania", "Luxembourg", "Macau", "Madagascar", "Malawi",
  "Malaysia", "Maldives", "Mali", "Malta", "Mauritania", "Mauritius", "Mexico", "Moldova", "Monaco", "Mongolia", "Montenegro", "Morocco",
  "Mozambique", "Myanmar", "Namibia", "Nepal", "Netherlands", "New Zealand", "Nicaragua", "Niger", "Nigeria", "North Macedonia",
  "Norway", "Oman", "Pakistan", "Panama", "Papua New Guinea", "Paraguay", "Peru", "Philippines", "Poland", "Portugal", "Qatar",
  "Romania", "Russia", "Rwanda", "Saudi Arabia", "Senegal", "Serbia", "Seychelles", "Sierra Leone", "Singapore", "Slovakia", "Slovenia",
  "Somalia", "South Africa", "South Korea", "South Sudan", "Spain", "Sri Lanka", "Sudan", "Suriname", "Sweden", "Switzerland", "Syria",
  "Taiwan", "Tajikistan", "Tanzania", "Thailand", "Togo", "Trinidad and Tobago", "Tunisia", "Turkey", "Turkmenistan", "Uganda",
  "Ukraine", "United Arab Emirates", "United Kingdom", "United States", "Uruguay", "Uzbekistan", "Venezuela", "Vietnam", "Yemen",
  "Zambia", "Zimbabwe", "Other"];
export const WORK_AUTH = opts([["IN", "India"], ["US", "United States"], ["GB", "United Kingdom"], ["CA", "Canada"],
  ["AU", "Australia"], ["SG", "Singapore"], ["AE", "UAE"], ["DE", "Germany"], ["NL", "Netherlands"], ["IE", "Ireland"],
  ["FR", "France"], ["SE", "Sweden"], ["CH", "Switzerland"], ["NZ", "New Zealand"], ["JP", "Japan"], ["SA", "Saudi Arabia"],
  ["QA", "Qatar"], ["MY", "Malaysia"], ["HK", "Hong Kong"], ["PL", "Poland"], ["ES", "Spain"], ["IT", "Italy"], ["BE", "Belgium"],
  ["DK", "Denmark"], ["FI", "Finland"], ["NO", "Norway"], ["AT", "Austria"], ["PT", "Portugal"], ["NP", "Nepal"], ["BD", "Bangladesh"],
  ["LK", "Sri Lanka"], ["KW", "Kuwait"], ["OM", "Oman"], ["BH", "Bahrain"]]);
export const VISA_STATUS = opts([["citizen", "Citizen / no visa needed"], ["permanent_resident", "Permanent resident / green card"],
  ["work_visa", "Work visa (H-1B, L-1, Skilled worker…)"], ["student_visa", "Student visa / OPT"],
  ["dependent_visa", "Dependent visa"], ["none", "No visa for other countries"]]);
export const NATIONALITIES = opts([["indian", "Indian"], ["american", "American"], ["british", "British"],
  ["canadian", "Canadian"], ["australian", "Australian"], ["nepali", "Nepali"], ["bangladeshi", "Bangladeshi"],
  ["sri_lankan", "Sri Lankan"], ["other", "Other"]]);

export const DEGREES = DEGREES_ALL;
export const BRANCHES = mergeNames(BRANCHES_ALL, BRANCHES_DATA);
// Clean degree names for the education entries / answers (the branch is asked separately). Older combined values
// ('B.Tech (Computer Science)') stay valid through DEGREES.
export const DEGREE_NAMES = ["B.Tech", "B.E.", "B.Sc", "BCA", "B.Com", "BBA", "BMS", "BA", "B.Arch", "B.Des", "B.Pharm", "B.Ed", "BFA",
  "BHM", "BJMC", "BPT", "BDS", "BAMS", "BHMS", "MBBS", "LLB", "BA LLB", "BBA LLB", "Integrated M.Tech", "Dual Degree (B.Tech + M.Tech)",
  "M.Tech", "M.E.", "MS", "MS (Research)", "M.Sc", "MCA", "MBA", "PGDM", "M.Com", "MA", "M.Arch", "M.Des", "M.Pharm", "M.Ed", "LLM",
  "MD", "MS (Medicine)", "MDS", "PG Diploma", "Ph.D", "Diploma", "Polytechnic Diploma", "ITI", "Class 12", "Class 10", "CA", "CS", "CFA", "CMA"];
export const HIGHEST_DEGREE = opts([["high_school", "High school (12th)"], ["diploma", "Diploma"],
  ["bachelor", "Bachelor's"], ["master", "Master's"], ["phd", "PhD"], ["other", "Other"]]);

const LANGUAGES_BASE = ["English", "Hindi", "Bengali", "Tamil", "Telugu", "Kannada", "Malayalam", "Marathi",
  "Gujarati", "Punjabi", "Odia", "Urdu", "Assamese", "Konkani", "Kashmiri", "Sindhi", "Nepali", "Manipuri", "Maithili",
  "Bodo", "Dogri", "Santali", "Sanskrit", "Tulu", "Bhojpuri", "Rajasthani", "Haryanvi", "Chhattisgarhi", "Khasi", "Mizo",
  "French", "German", "Spanish", "Portuguese", "Italian", "Dutch", "Russian", "Polish", "Turkish", "Arabic", "Persian",
  "Hebrew", "Japanese", "Korean", "Mandarin", "Cantonese", "Thai", "Vietnamese", "Indonesian", "Malay", "Tagalog",
  "Swahili", "Greek", "Swedish", "Norwegian", "Danish", "Finnish", "Czech", "Hungarian", "Romanian", "Ukrainian", "Sinhala"];
// curated order first (English, Hindi, ...), then the rest of data/languages.json
export const LANGUAGES = mergeNames(LANGUAGES_BASE, LANGUAGES_DATA);

const years = (n) => (n === 0 ? "Fresher (0)" : n === 1 ? "1 year" : n >= 30 ? "30+ years" : `${n} years`);
export const EXPERIENCE_YEARS = Array.from({ length: 31 }, (_, n) => o(n, years(n)));
export const NOTICE_DAYS = opts([["0", "Immediate joiner (0 days)"], ["15", "15 days or less"], ["30", "30 days (1 month)"],
  ["45", "45 days"], ["60", "60 days (2 months)"], ["90", "90 days (3 months)"], ["120", "More than 90 days"]]);
export const START_DAYS = opts([["0", "Immediately"], ["7", "Within 1 week"], ["15", "Within 15 days"], ["30", "Within 1 month"],
  ["45", "Within 45 days"], ["60", "Within 2 months"], ["90", "Within 3 months"]]);
const LPA = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 22, 25, 28, 30, 35, 40, 45, 50, 60, 70, 80, 100, 125, 150];
// 150+ LPA is stored as 200 (the matcher only needs "above 150").
export const CTC_150_PLUS = o(200, "₹150+ LPA");
export const CURRENT_CTC = [o(0, "Fresher / no current salary"), ...LPA.map((n) => o(n, `₹${n} LPA`)), CTC_150_PLUS];
export const EXPECTED_CTC = [o(0, "Open to discussion / as per norms"), ...LPA.map((n) => o(n, `₹${n} LPA`)), CTC_150_PLUS];
// last bonus / variable pay received, in LPA ("most recent bonus" questions want a figure; 0 = none)
export const BONUS_LPA = [o(0, "No bonus / not applicable"), ...[0.5, 1, 1.5, 2, 3, 4, 5, 7.5, 10, 15, 20, 30, 50].map((n) => o(n, `₹${n} LPA`))];
export const HOW_HEARD = opts(["LinkedIn", "Company website", "Job board", "Employee referral", "Social media", "Other"]);
export const GENDERS = opts([["male", "Male"], ["female", "Female"], ["non_binary", "Non-binary"], ["decline", "Prefer not to say"]]);
export const ETHNICITIES = opts([["asian", "Asian"], ["south_asian", "South Asian"], ["white", "White"],
  ["black", "Black or African"], ["hispanic", "Hispanic or Latino"], ["middle_eastern", "Middle Eastern"],
  ["mixed", "Two or more"], ["other", "Other"], ["decline", "Prefer not to say"]]);
export const MARITAL = opts([["single", "Single"], ["married", "Married"], ["divorced", "Divorced"], ["widowed", "Widowed"], ["decline", "Prefer not to say"]]);
export const DISABILITY = opts([["no", "No"], ["yes", "Yes"], ["decline", "Prefer not to say"]]);
export const VETERAN = opts([["no", "No, not a veteran"], ["yes", "Yes"], ["decline", "Prefer not to say"]]);

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const SKILLS = SKILLS_ALL;
export const SCHOOLS = SCHOOLS_ALL;
export const COMPANIES_COMMON = COMPANIES_ALL;
export const MAX_SKILLS = 80;

export const MIN_SCORE_LEVELS = [
  { value: 0, label: "Broad (more jobs)", help: "Every job that matches your titles and locations." },
  { value: 20, label: "Balanced", help: "Skips jobs whose description barely mentions your skills. Recommended." },
  { value: 30, label: "Strict", help: "Only jobs that clearly ask for your skills. Fewer applications." },
];
export const MIN_SCORE_DEFAULT = 20;
/** Saved prefs may hold an old slider value (0–100): show the nearest level (the matcher caps at 30 anyway). */
export const scoreLevel = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return MIN_SCORE_DEFAULT;
  return n >= 30 ? 30 : n >= 10 ? 20 : 0;
};

const thisYear = () => new Date().getFullYear();
export const GRAD_YEAR_MIN = 1900;
export const GRAD_YEARS = () => Array.from({ length: thisYear() + 4 - GRAD_YEAR_MIN + 1 }, (_, i) => o(thisYear() + 4 - i));

// ── text patterns ─────────────────────────────────────────────────────────
const NAME_RE = "^[\\p{L}][\\p{L} .'\\-]*$";
const OTHER_PHONE_CODES = (
  "Afghanistan 93|Albania 355|Algeria 213|Andorra 376|Angola 244|Argentina 54|Armenia 374|Austria 43|" +
  "Azerbaijan 994|Bahrain 973|Belarus 375|Belgium 32|Belize 501|Benin 229|Bhutan 975|Bolivia 591|" +
  "Bosnia and Herzegovina 387|Botswana 267|Brazil 55|Brunei 673|Bulgaria 359|Burkina Faso 226|Burundi 257|" +
  "Cambodia 855|Cameroon 237|Cape Verde 238|Central African Republic 236|Chad 235|Chile 56|China 86|Colombia 57|" +
  "Comoros 269|Congo 242|Costa Rica 506|Croatia 385|Cuba 53|Cyprus 357|Czech Republic 420|DR Congo 243|" +
  "Denmark 45|Djibouti 253|Ecuador 593|Egypt 20|El Salvador 503|Equatorial Guinea 240|Eritrea 291|Estonia 372|" +
  "Eswatini 268|Ethiopia 251|Fiji 679|Finland 358|France 33|Gabon 241|Gambia 220|Georgia 995|Ghana 233|" +
  "Greece 30|Guatemala 502|Guinea 224|Guinea-Bissau 245|Guyana 592|Haiti 509|Honduras 504|Hong Kong 852|" +
  "Hungary 36|Iceland 354|Indonesia 62|Iran 98|Iraq 964|Israel 972|Italy 39|Ivory Coast 225|Japan 81|Jordan 962|" +
  "Kenya 254|Kosovo 383|Kuwait 965|Kyrgyzstan 996|Laos 856|Latvia 371|Lebanon 961|Lesotho 266|Liberia 231|" +
  "Libya 218|Liechtenstein 423|Lithuania 370|Luxembourg 352|Macau 853|Madagascar 261|Malawi 265|Malaysia 60|" +
  "Maldives 960|Mali 223|Malta 356|Mauritania 222|Mauritius 230|Mexico 52|Moldova 373|Monaco 377|Mongolia 976|" +
  "Montenegro 382|Morocco 212|Mozambique 258|Myanmar 95|Namibia 264|New Zealand 64|Nicaragua 505|Niger 227|" +
  "Nigeria 234|North Macedonia 389|Norway 47|Oman 968|Pakistan 92|Palestine 970|Panama 507|Papua New Guinea 675|" +
  "Paraguay 595|Peru 51|Philippines 63|Poland 48|Portugal 351|Qatar 974|Romania 40|Russia / Kazakhstan 7|" +
  "Rwanda 250|Saudi Arabia 966|Senegal 221|Serbia 381|Seychelles 248|Sierra Leone 232|Slovakia 421|Slovenia 386|" +
  "Somalia 252|South Africa 27|South Korea 82|South Sudan 211|Spain 34|Sudan 249|Suriname 597|Sweden 46|" +
  "Switzerland 41|Syria 963|Taiwan 886|Tajikistan 992|Tanzania 255|Thailand 66|Togo 228|Tunisia 216|Turkey 90|" +
  "Turkmenistan 993|Uganda 256|Ukraine 380|Uruguay 598|Uzbekistan 998|Venezuela 58|Vietnam 84|Yemen 967|" +
  "Zambia 260|Zimbabwe 263"
).split("|").map((s) => ({ cc: s.slice(s.lastIndexOf(" ") + 1), name: s.slice(0, s.lastIndexOf(" ")) }));
// Mobile country codes: the dropdown next to the number. `re` checks the national number (digits only, no trunk 0).
export const PHONE_CODES = [
  { cc: "91", label: "India +91", re: /^[6-9]\d{9}$/, msg: "Enter a 10-digit mobile starting 6–9." },
  { cc: "1", label: "US / Canada +1", re: /^[2-9]\d{9}$/, msg: "Enter a 10-digit number, area code first." },
  { cc: "44", label: "UK +44", re: /^7\d{9}$/, msg: "Enter a 10-digit mobile starting 7 (no leading 0)." },
  { cc: "971", label: "UAE +971", re: /^5\d{8}$/, msg: "Enter a 9-digit mobile starting 5." },
  { cc: "65", label: "Singapore +65", re: /^[89]\d{7}$/, msg: "Enter an 8-digit mobile starting 8 or 9." },
  { cc: "61", label: "Australia +61", re: /^4\d{8}$/, msg: "Enter a 9-digit mobile starting 4 (no leading 0)." },
  { cc: "49", label: "Germany +49", re: /^1\d{9,10}$/, msg: "Enter a 10–11 digit mobile starting 1 (no leading 0)." },
  { cc: "31", label: "Netherlands +31", re: /^6\d{8}$/, msg: "Enter a 9-digit mobile starting 6." },
  { cc: "353", label: "Ireland +353", re: /^8\d{8}$/, msg: "Enter a 9-digit mobile starting 8." },
  { cc: "977", label: "Nepal +977", re: /^9\d{9}$/, msg: "Enter a 10-digit mobile starting 9." },
  { cc: "880", label: "Bangladesh +880", re: /^1\d{9}$/, msg: "Enter a 10-digit mobile starting 1." },
  { cc: "94", label: "Sri Lanka +94", re: /^7\d{8}$/, msg: "Enter a 9-digit mobile starting 7." },
  // every other country: the general E.164 rule (at most 15 digits with the code)
  ...OTHER_PHONE_CODES.map(({ cc, name }) => ({ cc, label: `${name} +${cc}`, re: new RegExp(`^\\d{6,${15 - cc.length}}$`), msg: "Enter the full number, digits only." })),
];
// numbers of these countries really start with 0; anywhere else a leading 0 is the trunk prefix and is dropped
const KEEPS_ZERO = new Set(["39", "225", "241", "242"]);
const dropTrunk = (cc, d) => (KEEPS_ZERO.has(cc) ? d : d.replace(/^0/, ""));
const phoneChars = (v) => String(v ?? "").replace(/[\s\-().]/g, "").replace(/^00(?=[1-9])/, "+");
// stored: '+91 98765 43210' (India, unchanged) or '+<code> <digits>' (the space marks where the code ends)
export const PHONE_RE = /^\+(91 [6-9]\d{4} \d{5}|\d{1,3} \d{6,14})$/;
const LINKEDIN_RE = "^https://([a-z]{2,3}\\.)?linkedin\\.com/in/[A-Za-z0-9\\-_%]{2,100}/?$";
export const ORG_RE = "^[\\p{L}\\p{N}][\\p{L}\\p{N} .,'&()/+\\-]*$";
const URL_RE = "^https://[A-Za-z0-9.-]+\\.[A-Za-z]{2,}(/[^\\s<>\"']*)?$";

// ── the questions ─────────────────────────────────────────────────────────
const q = (key, label, group, extra = {}) => ({ key, label, group, type: "text", required: true, ...extra });
const sel = (key, label, group, options, extra = {}) => q(key, label, group, { type: "select", options, ...extra });
const yn = (key, label, group, extra = {}) => q(key, label, group, { type: "yesno", options: YES_NO, ...extra });
// typed numbers: min / max / decimals / unit ('years' | 'days' | 'lpa'), checked by parseNumber + checkAnswer
const num = (key, label, group, spec, extra = {}) => q(key, label, group, { type: "number", ...spec, ...extra });
const YEARS_NUM = { unit: "years", min: 0, max: 50, decimals: 1, step: 0.5, numMsg: "Enter years between 0 and 50 (e.g. 4.5)." };
const DAYS_NUM = { unit: "days", min: 0, max: 180, decimals: 0, numMsg: "Enter days between 0 and 180." };
const LPA_NUM = { unit: "lpa", min: 0, max: 500, decimals: 2, numMsg: "Enter CTC in lakhs (e.g. 12.5) or full rupees (e.g. 12,50,000).", tooHighMsg: "That looks too high. Check the unit." };

const G_ID = "About you", G_CONTACT = "Contact", G_WORK = "Work and pay", G_EDU = "Education",
  G_AUTH = "Work permit", G_FORM = "Screening", G_EEO = "Diversity";
// The Role step asks these itself (step: "role"); the Your answers groups leave them out.
const ROLE = { step: "role" };
const NAME_MSG = "Letters, spaces, . ' - only.";
const ORG_MSG = "Letters, numbers and . , & ' ( ) / + - only.";

// Labels: short nouns for values, a short question ending in "?" for yes / no. No "(optional)" suffixes: the
// required ones carry a *.
export const QUESTIONS = [
  q("fields.first_name", "First name", G_ID, { gate: true, min: 1, max: 50, pattern: NAME_RE, patternMsg: NAME_MSG, help: "As on your ID." }),
  q("fields.last_name", "Last name", G_ID, { gate: true, min: 1, max: 50, pattern: NAME_RE, patternMsg: NAME_MSG }),
  q("fields.preferred_name", "Preferred name", G_ID, { required: false, min: 1, max: 40, pattern: NAME_RE, patternMsg: NAME_MSG }),
  q("facts.date_of_birth", "Date of birth", G_ID, { type: "date", widget: "calendar", minAge: 16, maxAge: 80, required: false, help: "Some forms need it. Without it we skip those jobs, free of charge." }),
  sel("facts.gender", "Gender", G_ID, GENDERS, { default: "decline" }),
  sel("facts.nationality", "Nationality", G_ID, NATIONALITIES, { default: "indian" }),
  q("facts.languages", "Languages", G_ID, { type: "multiselect", options: opts(LANGUAGES), maxItems: 10, default: "English", help: "Languages you can work in." }),

  q("fields.phone", "Mobile number", G_CONTACT, { gate: true, widget: "phone" }),
  q("fields.address_line1", "Address", G_CONTACT, { min: 5, max: 150, required: false, help: "House, street, area." }),
  sel("fields.state", "State", G_CONTACT, [...INDIAN_STATES.map((c) => o(c)), o("Outside India")]),
  sel("fields.city", "City", G_CONTACT, [...INDIAN_CITIES.map((c) => o(c)), o("Other")], { gate: true, allowOther: true, otherPattern: NAME_RE }),
  q("fields.postal_code", "PIN code", G_CONTACT, { required: false, pattern: "^[1-9][0-9]{5}$", patternMsg: "6 digits, not starting with 0.", inputMode: "numeric", max: 6, digits: true }),
  sel("fields.country", "Country", G_CONTACT, COUNTRIES.map((c) => o(c)), { gate: true, default: "India" }),
  // LinkedIn is asked by most job forms (an empty or refused one was the #1 skip): required unless the user has none
  yn("facts.has_linkedin", "Do you have a LinkedIn profile?", G_CONTACT, { required: false, default: "yes", help: "Most job forms ask for it." }),
  q("fields.linkedin", "LinkedIn URL", G_CONTACT, { requiredIf: { key: "facts.has_linkedin", equals: "yes" }, requiredMsg: "Paste your LinkedIn URL, or choose No above.", max: 200, pattern: LINKEDIN_RE, patternMsg: "Use https://www.linkedin.com/in/your-name", placeholder: "https://www.linkedin.com/in/your-name" }),
  q("fields.github", "GitHub or portfolio URL", G_CONTACT, { required: false, max: 200, pattern: URL_RE, patternMsg: "A full https:// link.", placeholder: "https://github.com/you" }),
  q("fields.website", "Website", G_CONTACT, { required: false, max: 200, pattern: URL_RE, patternMsg: "A full https:// link.", placeholder: "https://" }),

  num("facts.total_experience_years", "Total experience", G_WORK, YEARS_NUM, { gate: true, help: "In years, e.g. 4.5.", ...ROLE }),
  num("facts.relevant_experience_years", "Relevant experience", G_WORK, YEARS_NUM, { help: "In the roles you picked, e.g. 3.5." }),
  yn("facts.currently_employed", "Currently employed?", G_WORK, { gate: true }),
  q("fields.current_company", "Current employer", G_WORK, { min: 2, max: 80, suggest: "companies", pattern: ORG_RE, patternMsg: ORG_MSG, requiredIf: { key: "facts.currently_employed", equals: "yes" }, help: "Or your last one. We never apply here." }),
  q("fields.current_title", "Current job title", G_WORK, { min: 2, max: 80, suggest: "titles", pattern: ORG_RE, patternMsg: ORG_MSG, requiredIf: { key: "facts.currently_employed", equals: "yes" }, help: "Or your last one. Any title is fine." }),
  num("facts.notice_period_days", "Notice period", G_WORK, DAYS_NUM, { gate: true, chips: [0, 15, 30, 60, 90], help: "In days. 0 = immediate joiner." }),
  yn("facts.serving_notice", "Serving notice period?", G_WORK, { required: false, default: "no", showIf: { key: "facts.currently_employed", equals: "yes" }, help: "Yes if you have already resigned." }),
  q("facts.last_working_day", "Last working day", G_WORK, { type: "date", widget: "calendar", requiredIf: { key: "facts.serving_notice", equals: "yes" }, requiredMsg: "Pick your last working day, or choose No above.", lwd: true, showIf: { key: "facts.serving_notice", equals: "yes" }, help: "Your LWD at the current job." }),
  num("facts.earliest_start_days", "Earliest start", G_WORK, DAYS_NUM, { chips: [0, 7, 15, 30, 60], help: "Days after an offer." }),
  num("facts.current_ctc_lpa", "Current CTC", G_WORK, LPA_NUM, { help: "Per year, in lakhs (LPA). 0 if you are a fresher." }),
  num("facts.expected_ctc_lpa", "Expected CTC", G_WORK, LPA_NUM, { help: "Per year, in lakhs (LPA)." }),
  num("facts.last_bonus_lpa", "Last bonus received", G_WORK, LPA_NUM, { required: false, default: "0", help: "Per year, in lakhs (LPA). 0 if none." }),
  yn("facts.willing_to_relocate", "Willing to relocate?", G_WORK, { gate: true, default: "yes" }),
  yn("facts.willing_wfo", "Willing to work from office?", G_WORK, { default: "yes" }),
  yn("facts.willing_shifts", "Willing to work shifts?", G_WORK, { default: "no" }),

  sel("facts.highest_degree", "Highest education", G_EDU, HIGHEST_DEGREE),
  q("fields.degree", "Degree", G_EDU, { min: 2, max: 80, suggest: "degrees", pattern: ORG_RE, patternMsg: ORG_MSG, help: "Pick one or type your own." }),
  sel("facts.education_branch", "Branch", G_EDU, BRANCHES.map((d) => o(d)), { required: false, allowOther: true, otherPattern: ORG_RE, help: "Pick one or type your own." }),
  q("fields.school", "College", G_EDU, { min: 2, max: 120, suggest: "schools", pattern: ORG_RE, patternMsg: ORG_MSG }),
  q("facts.graduation_year", "Graduation year", G_EDU, { type: "select", options: "GRAD_YEARS" }),

  q("facts.work_authorized_in", "Countries you can work in", G_AUTH, { type: "multiselect", options: WORK_AUTH, maxItems: 10, joiner: ",", gate: true, default: "IN", help: "Without a new visa." }),
  sel("facts.visa_status", "Visa status", G_AUTH, VISA_STATUS, { default: "citizen", help: "For other countries." }),
  yn("facts.needs_sponsorship", "Need visa sponsorship?", G_AUTH, { gate: true, default: "no" }),

  sel("facts.how_did_you_hear", "How did you hear about the job?", G_FORM, HOW_HEARD, { default: "LinkedIn" }),
  yn("facts.previously_worked_here", "Worked at the company before?", G_FORM, { default: "no", help: "We answer No unless it is in your work history." }),
  yn("facts.has_referral", "Referred by an employee?", G_FORM, { default: "no" }),
  yn("facts.background_check", "Consent to a background check?", G_FORM, { default: "yes" }),
  yn("facts.non_compete", "Bound by a non-compete?", G_FORM, { default: "no" }),
  yn("facts.disciplinary_action", "Ever faced disciplinary action or criminal charges?", G_FORM, { required: false, default: "no", help: "Investigations by an employer or regulator count too." }),

  sel("facts.marital_status", "Marital status", G_EEO, MARITAL, { default: "decline" }),
  sel("facts.disability", "Disability", G_EEO, DISABILITY, { default: "decline" }),
  sel("facts.veteran", "Veteran status", G_EEO, VETERAN, { default: "decline" }),
  sel("facts.ethnicity", "Ethnicity", G_EEO, ETHNICITIES, { default: "decline" }),
];
export const GROUPS = [G_ID, G_CONTACT, G_WORK, G_EDU, G_AUTH, G_FORM, G_EEO];
// Setup pages (SetupPage.jsx): each page shows whole groups, so a page's save always carries every required answer
// of the groups it touches (missingRequired checks per group).
export const PAGE_GROUPS = { about: [G_ID, G_CONTACT], work: [G_WORK, G_EDU, G_AUTH], finish: [G_FORM, G_EEO] };
export const pageOfQuestion = (question) => (question && question.step === "role" ? "role"
  : Object.entries(PAGE_GROUPS).find(([, gs]) => gs.includes(question && question.group))?.[0] || "about");

/** options can be a lazy list name (graduation years depend on today's date). */
export const optionsOf = (question) => (question.options === "GRAD_YEARS" ? GRAD_YEARS() : question.options || []);
export const SCHEMA_BY_KEY = new Map(QUESTIONS.map((x) => [x.key, x]));
// suggestion lists of the free-text questions (also used to restore canonical casing)
export const SUGGEST_LISTS = {
  titles: () => CURRENT_TITLE_OPTIONS.map((x) => x.value),
  degrees: () => DEGREES,
  schools: () => SCHOOLS_ALL,
  companies: () => COMPANIES_ALL,
};

// ── validation (shared by client and server) ──────────────────────────────
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
const ANGLE_RE = /[<>]/;
export const MAX_FREE_LEN = 2000;
export const PREFS_KEYS = new Set(["titles", "locations", "min_score", "match_level" /* retired slider: accepted, never kept */, "blocked_companies", "current_employer", "apply_country"]);

/** Strip invisible / control characters, collapse spaces. */
export function cleanText(v) {
  return String(v ?? "").normalize("NFC").replace(CONTROL_RE, "").replace(/[ \t]+/g, " ").trim();
}

const formatPhone = (cc, d) => (cc === "91" ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : `+${cc} ${d}`);
/** '+<code>...' -> { cc, digits } (the longest listed code that fits), or null. */
function splitCode(d) {
  if (!d.startsWith("+")) return null;
  const rest = d.slice(1);
  const hit = PHONE_CODES.filter((c) => rest.startsWith(c.cc)).sort((a, b) => b.cc.length - a.cc.length)
    .find((c) => c.re.test(dropTrunk(c.cc, rest.slice(c.cc.length)))) || PHONE_CODES.find((c) => rest.startsWith(c.cc));
  return hit ? { cc: hit.cc, digits: dropTrunk(hit.cc, rest.slice(hit.cc.length)) } : null;
}
/**
 * Mobile -> '+91 98765 43210' (India) / '+44 7911123456' (other listed codes), or null.
 * Accepts '+<code> number' or '00<code> number', and for India also 91 / 0 prefixes; spaces, dashes and brackets are ignored.
 */
export function normalisePhone(v) {
  let d = phoneChars(v);
  const split = splitCode(d);
  if (split) {
    const c = PHONE_CODES.find((x) => x.cc === split.cc);
    return c.re.test(split.digits) ? formatPhone(c.cc, split.digits) : null;
  }
  if (d.startsWith("+")) return null;
  if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) return null;
  return formatPhone("91", d);
}
/** The error for a mobile that does not fit its country code ("Enter a 10-digit mobile starting 6–9."). */
export function phoneMessage(v) {
  const d = phoneChars(v);
  const split = splitCode(d);
  const c = split ? PHONE_CODES.find((x) => x.cc === split.cc) : !d.startsWith("+") ? PHONE_CODES[0] : null;
  return c ? c.msg : "Pick the country code, then type the mobile number (digits only).";
}
/** National digits shown grouped: India '98765 43210', others in blocks of 3-4. */
export function maskPhoneDigits(cc, digits) {
  const d = String(digits ?? "").replace(/\D/g, "");
  if (cc === "91") return d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d;
  return d.replace(/(\d{3})(?=\d{4})/g, "$1 ").trim();
}
/** What is typed in the digits box -> the digits to keep: no trunk 0 (except where numbers start with 0), E.164 length. */
export function typedPhoneDigits(cc, raw) {
  return dropTrunk(cc, String(raw ?? "").replace(/\D/g, "")).slice(0, cc === "91" ? 11 : 15 - cc.length);
}
/** Stored phone -> { cc, digits } for the code dropdown + digits box (India when unknown). */
export function splitPhone(v) {
  const d = phoneChars(v);
  const split = splitCode(d);
  if (split) return split;
  const n = normalisePhone(d);
  return n ? { cc: "91", digits: n.replace(/\D/g, "").slice(2) } : { cc: "91", digits: d.replace(/\D/g, "") };
}

function matchOption(options, raw) {
  const v = String(raw).trim().toLowerCase();
  return options.find((op) => op.value.toLowerCase() === v || op.label.toLowerCase() === v) || null;
}

const squash = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
/**
 * A resume-parsed value -> the closest option ({value,label}) or null: exact value / label, then the same words,
 * then the longest option the text contains ('Senior Backend Engineer II' -> 'Backend Engineer'), then the
 * shortest option that contains the text. Used to map parsed values into the setup dropdowns for confirmation.
 */
export function closestOption(options, raw) {
  const t = squash(String(raw ?? "").replace(/\b([1-3])\s*$/, (_, d) => ["I", "II", "III"][d - 1]));
  if (!t) return null;
  const list = options || [];
  const hit = matchOption(list, String(raw)) || list.find((op) => squash(op.value) === t || squash(op.label) === t);
  if (hit) return hit;
  const within = list.filter((op) => squash(op.label).length >= 3 && ` ${t} `.includes(` ${squash(op.label)} `))
    .sort((a, b) => squash(b.label).length - squash(a.label).length);
  if (within.length) return within[0];
  if (t.length < 3) return null;
  return list.filter((op) => ` ${squash(op.label)} `.includes(` ${t} `))// the generic option first ('MBA / PGDM' before 'MBA (HR)'), then the shortest
    .sort((a, b) => (a.label.includes("(") - b.label.includes("(")) || a.label.length - b.label.length)[0] || null;
}

function ageOn(iso, today) {
  const [y, m, d] = iso.split("-").map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age--;
  return age;
}

/**
 * Check one answer against its schema question. Returns { ok: true, value } with the canonical stored string
 * ('' = empty) or { ok: false, message }. Emptiness is not an error here; see missingRequired.
 */
export function checkAnswer(question, raw, { today = new Date(), answers = null } = {}) {
  const qq = question;
  if (raw === null || raw === undefined) return { ok: true, value: "" };
  if (Array.isArray(raw)) raw = raw.join(qq.joiner || ", ");
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") return { ok: false, message: "Must be text or a number." };
  let v = cleanText(raw);
  if (!v) return { ok: true, value: "" };
  if (v.length > MAX_FREE_LEN) return { ok: false, message: "Too long." };
  const options = optionsOf(qq);
  switch (qq.type) {
    case "select":
    case "yesno": {
      const hit = matchOption(options, v);
      if (hit) return { ok: true, value: hit.value };
      // numeric dropdowns: an older typed number ('2549000', '25 LPA', '4.5') snaps to the nearest option
      const snapped = qq.numeric ? snapNumber(options, v, qq.numeric === "lpa") : null;
      if (snapped) return { ok: true, value: snapped.value };
      if (qq.allowOther) {
        // a typed "Other" value: short text under the same character rules, no angle brackets
        if (ANGLE_RE.test(v)) return { ok: false, message: "Remove < and > characters." };
        if (v.length < 2 || v.length > 60) return { ok: false, message: "Type 2 to 60 characters for Other." };
        if (qq.otherPattern && !new RegExp(qq.otherPattern, "u").test(v)) return { ok: false, message: "Use letters, numbers and . , & ' ( ) / + - only." };
        return { ok: true, value: v };
      }
      return { ok: false, message: "Choose one of the options." };
    }
    case "multiselect": {
      const parts = v.split(",").map((s) => s.trim()).filter(Boolean);
      const out = [];
      for (const p of parts) {
        const hit = matchOption(options, p);
        if (!hit) return { ok: false, message: `"${p.slice(0, 40)}" is not one of the options.` };
        if (!out.includes(hit.value)) out.push(hit.value);
      }
      if (qq.maxItems && out.length > qq.maxItems) return { ok: false, message: `Pick at most ${qq.maxItems}.` };
      return { ok: true, value: out.join(qq.joiner || ", ") };
    }
    case "number": {
      const r = checkNumber(qq, v);
      if (!r.ok) return r;
      // cross-field: relevant experience cannot exceed total (only when the total is known)
      if (qq.key === "facts.relevant_experience_years" && answers) {
        const total = parseNumber(answers["facts.total_experience_years"], "years");
        if (total !== null && total >= 0 && Number(r.value) > total) return { ok: false, message: `Can't exceed total experience (${fmtNum(total, 1)}).` };
      }
      return r;
    }
    case "date": {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, message: "Pick the day, month and year." };
      const [y, m, d] = v.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return { ok: false, message: "That date does not exist." };
      if (qq.lwd) {
        // a last working day: from 6 months ago to a year ahead
        const t0 = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
        const days = Math.round((dt.getTime() - t0) / 86400000);
        if (days < -183) return { ok: false, message: "That date is too far in the past." };
        if (days > 366) return { ok: false, message: "Pick a date within the next year." };
      }
      if (qq.minAge != null || qq.maxAge != null) {
        const age = ageOn(v, today);
        if (qq.minAge != null && age < qq.minAge) return { ok: false, message: `You must be at least ${qq.minAge}.` };
        if (qq.maxAge != null && age > qq.maxAge) return { ok: false, message: "Check the year." };
      }
      return { ok: true, value: v };
    }
    default: {
      if (qq.key === "fields.phone") {
        const p = normalisePhone(v);
        if (p) return { ok: true, value: p };
        return { ok: false, message: phoneMessage(v) };
      }
      // "-", "n/a" ... typed for something the user does not have: treated as empty (an optional field passes, a required one says "Required.")
      if (PLACEHOLDER_RE.test(v)) return { ok: true, value: "" };
      if (URL_KEYS.has(qq.key)) v = normaliseUrl(v, qq.key);
      if (ANGLE_RE.test(v)) return { ok: false, message: "Remove < and > characters." };
      if (qq.min && v.length < qq.min) return { ok: false, message: `At least ${qq.min} characters.` };
      if (qq.max && v.length > qq.max) return { ok: false, message: `At most ${qq.max} characters.` };
      if (qq.pattern && !new RegExp(qq.pattern, "u").test(v)) return { ok: false, message: qq.patternMsg || "Invalid format." };
      // a typed suggestion keeps the list's casing ('backend engineer' -> 'Backend Engineer')
      const list = SUGGEST_LISTS[qq.suggest];
      const canon = list && list().find((x) => x.toLowerCase() === v.toLowerCase());
      return { ok: true, value: canon || v };
    }
  }
}

// older saved dropdown labels ('Fresher (0)', '30+ years', 'More than 90 days', '₹150+ LPA') -> their number
const LEGACY_NUMBER_LISTS = { years: () => EXPERIENCE_YEARS, days: () => [...NOTICE_DAYS, ...START_DAYS], lpa: () => [...CURRENT_CTC, ...EXPECTED_CTC, ...BONUS_LPA] };
const NUM_TOKEN_RE = /^(\d+(?:\.\d+)?|\.\d+)(lpa|lakhsperannum|lakhs?|lacs?|l|k|thousands?|cr|crores?|years?|yrs?|y|days?|d|months?|mos?|m|weeks?|wks?|w)?$/;

/**
 * Typed text -> { n, scaled } or null. unit: 'years' | 'days' | 'lpa' (anything else: plain number).
 * Accepts ₹ / Rs / INR, commas (Indian or western grouping), lakh / L / LPA, cr, k, months -> days (x30),
 * weeks -> days (x7), months -> years (/12); for LPA a bare figure >= 1000 is full rupees per year (/1,00,000).
 * `scaled` is true when a unit conversion happened (the result is then rounded, not checked for decimals).
 */
function parseNumberDetail(raw, unit = "") {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? { n: raw, scaled: false } : null;
  const s0 = String(raw).trim();
  if (!s0) return null;
  const legacyList = LEGACY_NUMBER_LISTS[unit];
  if (legacyList) {
    const hit = matchOption(legacyList(), s0);
    if (hit && /\D/.test(s0)) return { n: Number(hit.value), scaled: true };
  }
  let t = s0.toLowerCase().replace(/[,₹\s]/g, "").replace(/^(rs\.?|inr)/, "").replace(/(perannum|peryear|pa|\/yr|\/year|p\.a\.?)$/, "");
  if (/^(immediate(ly)?|immediatejoiner|now|fresher|none|nil|zero)$/.test(t)) return { n: 0, scaled: false };
  t = t.replace(/\+$/, "");
  const m = NUM_TOKEN_RE.exec(t);
  if (!m) return null;
  let n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const u = m[2] || "";
  let scaled = false;
  if (unit === "lpa") {
    if (/^(cr|crore)/.test(u)) { n *= 100; scaled = true; }
    else if (u === "k" || /^thousand/.test(u)) { n /= 100; scaled = true; }
    else if (u && !/^(lpa|lakh|lac|l$)/.test(u)) return null;
    else if (!u && n >= 1000) { n /= 100000; scaled = true; }
  } else if (unit === "days") {
    if (/^(month|mo|m$)/.test(u)) { n *= 30; scaled = true; }
    else if (/^(week|wk|w$)/.test(u)) { n *= 7; scaled = true; }
    else if (/^(y|l|k|c)/.test(u)) return null;
  } else if (unit === "years") {
    if (/^(month|mo|m$)/.test(u)) { n /= 12; scaled = true; }
    else if (/^(d|w|l|k|c)/.test(u)) return null;
  }
  return { n, scaled };
}

/** Typed text -> a number in `unit` ('years' | 'days' | 'lpa'), or null. '25,49,000' -> 25.49, '₹1.2 cr' -> 120, '2 months' -> 60. */
export function parseNumber(raw, unit = "") {
  const r = parseNumberDetail(raw, unit);
  return r ? r.n : null;
}

/** 4.50 -> '4.5', 25.4900001 -> '25.49' (at most `decimals` places, no trailing zeros). */
export function fmtNum(n, decimals = 2) {
  return String(Number(Number(n).toFixed(decimals)));
}

/** A number question's check -> { ok, value } with the canonical plain number string, or { ok: false, message }. */
export function checkNumber(qq, raw) {
  const msg = qq.numMsg || "Enter a number.";
  const r = parseNumberDetail(raw, qq.unit);
  if (!r || r.n < 0) return { ok: false, message: msg };
  const decimals = qq.decimals ?? 2;
  let n = r.n;
  if (r.scaled) n = Number(n.toFixed(decimals));
  else {
    const frac = (/\.(\d+)/.exec(String(raw).replace(/,/g, "")) || [, ""])[1].replace(/0+$/, "");
    if (frac.length > decimals) return { ok: false, message: decimals === 0 ? msg : `${msg.replace(/\.$/, "")}. Up to ${decimals} decimal${decimals === 1 ? "" : "s"}.` };
  }
  if (qq.max != null && n > qq.max) return { ok: false, message: qq.tooHighMsg || msg };
  if (qq.min != null && n < qq.min) return { ok: false, message: msg };
  return { ok: true, value: fmtNum(n, decimals) };
}

/** Soft notes that never block (expected CTC below current) -> { key: note }. */
export function softWarnings(values = {}) {
  const out = {};
  const cur = parseNumber(values["facts.current_ctc_lpa"], "lpa");
  const exp = parseNumber(values["facts.expected_ctc_lpa"], "lpa");
  if (cur !== null && exp !== null && exp > 0 && exp < cur) out["facts.expected_ctc_lpa"] = "Lower than your current CTC. Is that right?";
  return out;
}

/** '2549000' / '25.5 LPA' / '₹25L' -> the option whose number is nearest ({value,label}) or null. Rupees (>= 1000) become LPA. */
export function snapNumber(options, raw, lpa = false) {
  let n = parseNumber(raw, lpa ? "lpa" : "days");
  if (n === null) return null;
  const nums = options.map((op) => ({ op, n: Number(op.value) })).filter((x) => Number.isFinite(x.n));
  if (!nums.length) return null;
  if (lpa && n > 0 && n < 1) n = 1;
  return nums.reduce((best, x) => (Math.abs(x.n - n) < Math.abs(best.n - n) ? x : best)).op;
}

const PLACEHOLDER_RE = /^(?:-+|–|—|n\/?a|na|nil|none|not applicable|not available)$/i;
const URL_KEYS = new Set(["fields.linkedin", "fields.github", "fields.website"]);
const TRACKING_RE = /^(utm_[a-z_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|trk|trkInfo|ref|ref_src|si|_hsenc|_hsmi|originalSubdomain)$/i;
/** Drop tracking query params (utm_*, fbclid, gclid, trk ...) and an empty '?'. */
export function stripTracking(u) {
  const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(u);
  if (!m || !m[2]) return u;
  const kept = m[2].slice(1).split("&").filter((kv) => kv && !TRACKING_RE.test(kv.split("=")[0]));
  return `${m[1]}${kept.length ? `?${kept.join("&")}` : ""}${m[3] || ""}`;
}
/** 'linkedin.com/in/x?trk=1' / 'http://www.github.com/x/' -> 'https://...' (query and fragment dropped for LinkedIn). */
export function normaliseUrl(v, key = "") {
  let u = String(v ?? "").trim();
  if (!u || /\s/.test(u)) return u;
  if (/^http:\/\//i.test(u)) u = `https://${u.slice(7)}`;
  else if (!/^https:\/\//i.test(u) && /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(\/|$)/.test(u)) u = `https://${u}`;
  if (key === "fields.linkedin") return u.replace(/[?#].*$/, "");
  return stripTracking(u);
}

/** Is this question shown given the other answers? (showIf: { key, equals }) */
export function isShown(question, answers = {}) {
  if (!question || !question.showIf) return true;
  return String(answers[question.showIf.key] ?? "").toLowerCase() === String(question.showIf.equals).toLowerCase();
}

/** Is this question required given the other answers? */
export function isRequired(question, answers = {}) {
  if (question.requiredIf) {
    return String(answers[question.requiredIf.key] ?? "").toLowerCase() === String(question.requiredIf.equals).toLowerCase();
  }
  return !!question.required;
}

/**
 * Required answers a save leaves blank: every required question in a group the save touches (the Your answers
 * step saves one group per Continue) and any question whose requiredIf a saved key switches on.
 * Role-step questions (step: "role") are saved on their own and are checked by themselves.
 * `keys`: the standard keys in the request; `merged`: the stored answers with the request applied.
 * `whole: false`: the page shows only part of a group (all-roles setup), so only what was sent, and what it switches on, counts.
 * -> { key: "Required." }
 */
export function missingRequired(keys = [], merged = {}, { whole = true } = {}) {
  const sent = keys.map((k) => SCHEMA_BY_KEY.get(k)).filter(Boolean);
  const groups = new Set(!whole ? [] : sent.filter((x) => x.step !== "role").map((x) => x.group));
  const out = {};
  for (const question of QUESTIONS) {
    const inScope = sent.includes(question)
      || (question.step !== "role" && groups.has(question.group))
      || (question.requiredIf && keys.includes(question.requiredIf.key));
    if (!inScope || !isRequired(question, merged)) continue;
    const v = merged[question.key];
    if (v === undefined || v === null || String(v).trim() === "") out[question.key] = question.requiredMsg || "Required.";
  }
  return out;
}

/**
 * The user is never stuck on a field they may leave empty: errors of OPTIONAL questions (given `values`) are split
 * off. The caller saves those as empty and shows `cleared` as a note; only `blocking` stops Continue.
 * -> { blocking: {key: message}, cleared: [{key, label, message}] }
 */
export function splitOptionalErrors(errors = {}, values = {}) {
  const blocking = {};
  const cleared = [];
  for (const [key, message] of Object.entries(errors || {})) {
    const question = SCHEMA_BY_KEY.get(key);
    if (question && !isRequired(question, values)) cleared.push({ key, label: question.label, message });
    else blocking[key] = message;
  }
  return { blocking, cleared };
}

/** Validate a whole setup form -> { values: {key: canonical}, errors: {key: message} }. */
export function validateSetupAnswers(answers = {}, { today } = {}) {
  const values = {};
  const errors = {};
  for (const question of QUESTIONS) {
    const r = checkAnswer(question, answers[question.key], { today, answers });
    if (!r.ok) { errors[question.key] = r.message; continue; }
    if (r.value) values[question.key] = r.value;
  }
  for (const question of QUESTIONS) {
    if (!errors[question.key] && !values[question.key] && isRequired(question, values)) errors[question.key] = question.requiredMsg || "Required.";
  }
  return { values, errors };
}

// ── preferences ───────────────────────────────────────────────────────────
/** prefs -> { prefs, errors }. Titles 1..5 from the curated list, locations 1..10 from LOCATION_OPTIONS,
 *  min_score one of the three levels (missing -> Balanced; `saved` = the stored prefs, whose old slider value is
 *  snapped to the nearest level when sent back unchanged). Canonical casing is restored. */
export function validatePrefsInput(prefs = {}, { saved } = {}) {
  const errors = {};
  const out = {};
  // whitelist: unknown keys are rejected (keys an older save already holds are dropped quietly)
  for (const [k, v] of Object.entries(prefs)) {
    if (k === "match_level") continue;
    if (PREFS_KEYS.has(k)) out[k] = v;
    else if (!(saved && typeof saved === "object" && k in saved)) errors[k] = "Unknown setting.";
  }
  const pick = (field, list, max, label) => {
    const raw = prefs[field];
    // a value the server already stored (a role typed in onboarding) stays valid although it is not in the list
    const kept = saved && typeof saved === "object" && Array.isArray(saved[field]) ? saved[field].filter((x) => typeof x === "string") : [];
    if (raw === undefined) { errors[field] = `Choose at least one ${label}.`; return; }
    if (!Array.isArray(raw)) { errors[field] = `Must be a list of ${label}s.`; return; }
    const vals = [];
    for (const item of raw) {
      if (typeof item !== "string") { errors[field] = `Must be a list of ${label}s.`; return; }
      const known = kept.find((x) => x.toLowerCase() === cleanText(item).toLowerCase());
      const hit = matchOption(list, cleanText(item)) || (known ? { value: known } : null);
      if (!hit) { errors[field] = `"${cleanText(item).slice(0, 40)}" is not in the ${label} list.`; return; }
      if (!vals.includes(hit.value)) vals.push(hit.value);
    }
    if (!vals.length) errors[field] = `Choose at least one ${label}.`;
    else if (vals.length > max) errors[field] = `Choose at most ${max} ${label}s.`;
    out[field] = vals;
  };
  pick("titles", TITLE_OPTIONS, MAX_TITLES, "job title");
  pick("locations", LOCATION_OPTIONS, MAX_LOCATIONS, "location");
  // apply country (US / IN / EU): optional here (the API fills it from the profile when missing)
  if (prefs.apply_country !== undefined && prefs.apply_country !== null && prefs.apply_country !== "") {
    const m = APPLY_COUNTRIES.includes(String(prefs.apply_country).toUpperCase()) ? String(prefs.apply_country).toUpperCase() : null;
    if (!m) errors.apply_country = "Choose India, United States or Europe.";
    else {
      out.apply_country = m;
      // a location of another market (picked before switching the country) would never match: rejected
      const allowed = locationUiOptions(m).map((x) => x.value.toLowerCase());
      const extra = m === "IN" ? LOCATION_OPTIONS.filter((x) => !US_LOCATION_UI_OPTIONS.includes(x) && !EU_LOCATION_UI_OPTIONS.includes(x)).map((x) => x.value.toLowerCase()) : [];
      // a city typed in onboarding is in no list: it stays valid while the country it was saved with stays the same
      const sameCountry = saved && typeof saved === "object" && String(saved.apply_country || m).toUpperCase() === m;
      const typed = (l) => !!sameCountry && !matchOption(LOCATION_OPTIONS, l);
      const bad = (out.locations || []).find((l) => l !== "Remote" && !allowed.includes(l.toLowerCase()) && !extra.includes(l.toLowerCase()) && !typed(l));
      if (bad && !errors.locations) errors.locations = `"${bad}" is not in ${APPLY_COUNTRY_LABELS[m]}.`;
    }
  } else delete out.apply_country;
  const legacy = saved && saved.min_score !== undefined && saved.min_score !== null && Number(out.min_score) === Number(saved.min_score);
  // missing (older saved prefs never had one) -> Balanced; an old slider value sent back unchanged -> nearest level
  if (out.min_score === undefined || out.min_score === null || out.min_score === "") out.min_score = MIN_SCORE_DEFAULT;
  else if (legacy && Number.isFinite(Number(out.min_score))) out.min_score = scoreLevel(out.min_score);
  else if (!MIN_SCORE_LEVELS.some((l) => l.value === Number(out.min_score))) errors.min_score = "Choose Broad, Balanced or Strict.";
  else out.min_score = Number(out.min_score);
  return { prefs: out, errors };
}

export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

// ── parsed resume (aa_profiles.profile) ────────────────────────────────────
export const PROFILE_KEYS = new Set(["name", "first_name", "last_name", "email", "phone", "location", "city", "state", "country",
  "linkedin", "github", "website", "summary", "headline", "skills", "experience", "education", "languages", "projects",
  "certifications", "achievements", "total_experience_years", "current_title", "current_company", "source",
  "resume_path", "resume_name", "resume_uploaded_at", "consent_at", "parsed_at"]);

const MONTH_ABBR = MONTH_NAMES.map((m) => m.slice(0, 3).toLowerCase());
const PRESENT_RE = /^(present|current|now|ongoing|till date|to date)$/i;

/** 'YYYY-MM' / 'YYYY' / 'Aug 2024' / 'August 2024' / 'Present' -> 'YYYY-MM' | 'Present' | '' (empty) | null (invalid). */
export function normaliseMonth(v, { today = new Date() } = {}) {
  const t = cleanText(v);
  if (!t) return "";
  if (PRESENT_RE.test(t)) return "Present";
  let y, m;
  let hit = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (hit) { y = +hit[1]; m = +hit[2]; }
  else if ((hit = /^(\d{4})$/.exec(t))) { y = +hit[1]; m = 1; }
  else if ((hit = /^([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(t))) { y = +hit[2]; m = MONTH_ABBR.indexOf(hit[1].slice(0, 3).toLowerCase()) + 1; }
  else if ((hit = /^(\d{1,2})[/-](\d{4})$/.exec(t))) { m = +hit[1]; y = +hit[2]; }
  else return null;
  if (!(m >= 1 && m <= 12) || y < 1900 || y > today.getFullYear() + 6) return null;
  return `${y}-${String(m).padStart(2, "0")}`;
}

/** Strip < > and control characters from every string in a draft value (deep). */
const strip = (v) => (typeof v === "string" ? cleanText(v).replace(/[<>]/g, "") : Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)])) : v);

/**
 * Validate + canonicalise the reviewed resume draft -> { profile, errors }.
 * Unknown top-level keys are rejected, < > are stripped, dates become 'YYYY-MM' / 'Present' (end >= start),
 * degree / year / skills / languages / education entries are checked. `strict` also requires one skill.
 * The worker fills "past experience" (title / company) and "skills" from it, so every experience entry needs both.
 */
export function sanitizeProfileDraft(p = {}, { strict = false, today = new Date() } = {}) {
  const errors = {};
  const out = {};
  const str = (v) => (v === null || v === undefined ? "" : typeof v === "string" || typeof v === "number" ? String(v) : null);
  if (!p || typeof p !== "object" || Array.isArray(p)) return { profile: {}, errors: { profile: "Must be an object." } };
  for (const [k, v] of Object.entries(p)) {
    if (k === "suggested_answers") continue; // parser hint used to pre-fill the questions; never stored
    if (!PROFILE_KEYS.has(k)) { errors[k] = "Unknown field."; continue; }
    if (k === "skills" || k === "experience" || k === "education" || k === "languages") continue;
    if (Array.isArray(v) || (v && typeof v === "object")) { if (["projects", "certifications", "achievements"].includes(k)) out[k] = strip(v); else errors[k] = "Invalid value."; continue; }
    const t = str(v);
    if (t === null || t.length > 4000) { errors[k] = "Too long."; continue; }
    out[k] = typeof v === "number" ? v : strip(v);
  }
  if (p.skills !== undefined) {
    const list = Array.isArray(p.skills) ? p.skills : null;
    if (!list) errors.skills = "Skills must be a list.";
    else if (list.length > MAX_SKILLS) errors.skills = `At most ${MAX_SKILLS} skills.`;
    else {
      const names = list.map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? str(x.name) : null));
      if (names.some((t) => t === null || cleanText(t).length > 60)) errors.skills = "Each skill is a short name (60 characters max).";
      else out.skills = [...new Set(names.map((t) => strip(t)).filter(Boolean))];
    }
  }
  if (strict && !(Array.isArray(p.skills) && p.skills.some((x) => cleanText(typeof x === "string" ? x : x && x.name).length > 0))) errors.skills = "Add at least one skill.";
  if (p.languages !== undefined) {
    if (!Array.isArray(p.languages) || p.languages.length > 20) errors.languages = "Languages must be a list (20 max).";
    else {
      const names = p.languages.map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? str(x.name ?? x.language) : null));
      if (names.some((t) => t === null || !/^[\p{L}][\p{L} .'\-()]{1,39}$/u.test(cleanText(t)))) errors.languages = "Each language is a name (letters only, 40 max).";
      else out.languages = [...new Set(names.map((t) => strip(t)))];
    }
  }
  const dateField = (e, i, prefix, f) => {
    if (e[f] === undefined || e[f] === null || e[f] === "") return "";
    const d = normaliseMonth(e[f], { today });
    if (d === null) { errors[`${prefix}.${i}.${f}`] = "Pick a month and year (or Present)."; return null; }
    return d;
  };
  const checkRange = (prefix, i, s, e, allowPresentEnd) => {
    if (e === "Present" && !allowPresentEnd) { errors[`${prefix}.${i}.end`] = "Use a real end date."; return; }
    if (s === "Present") { errors[`${prefix}.${i}.start`] = "Start cannot be Present."; return; }
    if (s && e && e !== "Present" && e < s) errors[`${prefix}.${i}.end`] = "End must be on or after the start.";
    if (s && s > `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`) errors[`${prefix}.${i}.start`] = "Start cannot be in the future.";
  };
  // plain-line lists (what the resume parser produces) are trimmed to the limit instead of blocking the user
  const trimLines = (list, max) => (Array.isArray(list) && list.length > max && list.every((x) => typeof x === "string") ? list.slice(0, max) : list);
  p = { ...p, experience: trimLines(p.experience, 30), education: trimLines(p.education, 10) };
  if (p.experience === undefined) delete p.experience;
  if (p.education === undefined) delete p.education;
  if (p.experience !== undefined) {
    if (!Array.isArray(p.experience) || p.experience.length > 30) errors.experience = "Experience must be a list (30 entries max).";
    else {
      out.experience = p.experience.map((e, i) => {
        if (typeof e === "string") return strip(e).slice(0, 500);   // old parser output: plain lines
        if (!e || typeof e !== "object" || Array.isArray(e)) { errors[`experience.${i}`] = "Invalid entry."; return e; }
        const o2 = {};
        for (const [f, v] of Object.entries(e)) {
          if (v && typeof v === "object" && f !== "bullets") continue;
          o2[f] = f === "bullets" ? strip(Array.isArray(v) ? v.slice(0, 30).map((b) => String(b).slice(0, 500)) : []) : typeof v === "string" ? strip(v) : v;
        }
        for (const f of ["title", "company"]) {
          const t = cleanText(str(e[f]) ?? "");
          if (!t) errors[`experience.${i}.${f}`] = `Add the ${f === "title" ? "job title" : "company"}.`;
          else if (t.length > 120) errors[`experience.${i}.${f}`] = "At most 120 characters.";
        }
        for (const f of ["description", "location"]) if (o2[f] !== undefined && String(o2[f]).length > 2000) errors[`experience.${i}.${f}`] = "Too long.";
        const s0 = dateField(e, i, "experience", "start");
        const e0 = dateField(e, i, "experience", "end");
        if (s0 !== null) o2.start = s0;
        if (e0 !== null) o2.end = e0;
        if (s0 !== null && e0 !== null) checkRange("experience", i, s0, e0, true);
        return o2;
      });
    }
  }
  if (p.education !== undefined) {
    if (!Array.isArray(p.education) || p.education.length > 10) errors.education = "Education must be a list (10 entries max).";
    else {
      const maxYear = today.getFullYear() + 6;
      out.education = p.education.map((e, i) => {
        if (typeof e === "string") return strip(e).slice(0, 500);
        if (!e || typeof e !== "object" || Array.isArray(e)) { errors[`education.${i}`] = "Invalid entry."; return e; }
        const o2 = {};
        for (const [f, v] of Object.entries(e)) { if (v && typeof v === "object") continue; o2[f] = typeof v === "string" ? strip(v) : v; }
        for (const f of ["school", "institution"]) if (o2[f] !== undefined && String(o2[f]).length > 120) errors[`education.${i}.${f}`] = "At most 120 characters.";
        if (o2.degree !== undefined && o2.degree !== "") {
          const d = cleanText(String(o2.degree));
          const hit = DEGREES.find((x) => x.toLowerCase() === d.toLowerCase());
          if (hit) o2.degree = hit;
          else if (d.length < 2 || d.length > 80 || !new RegExp(ORG_RE, "u").test(d)) errors[`education.${i}.degree`] = "Pick a degree, or choose Other and type it (80 characters max).";
        }
        for (const f of ["year", "end_year", "start_year"]) {
          if (o2[f] === undefined || o2[f] === "" || o2[f] === null) continue;
          const y = Number(o2[f]);
          if (!/^\d{4}$/.test(String(o2[f]).trim()) || y < 1900 || y > maxYear) errors[`education.${i}.${f}`] = `Pick a year between 1900 and ${maxYear}.`;
          else o2[f] = String(y);
        }
        const s0 = dateField(e, i, "education", "start");
        const e0 = dateField(e, i, "education", "end");
        if (s0 !== null && e.start !== undefined) o2.start = s0;
        if (e0 !== null && e.end !== undefined) o2.end = e0;
        if (s0 !== null && e0 !== null) checkRange("education", i, s0, e0, true);
        if (o2.start_year && o2.end_year && Number(o2.end_year) < Number(o2.start_year)) errors[`education.${i}.end_year`] = "End year must be on or after the start year.";
        return o2;
      });
    }
  }
  return { profile: out, errors };
}

/** Errors only (same checks as sanitizeProfileDraft). */
export function validateProfileDraft(p = {}, opts = {}) {
  return sanitizeProfileDraft(p, opts).errors;
}
