/**
 * Tech-roles-only filter for the jobs board: engineering roles only (SDE / SWE / MTS / backend / frontend / full stack /
 * mobile / SDET / security / systems / platform / devops / SRE / data / ML / AI engineers, architects, ML scientists).
 * Product, program and project roles, analysts, low-code/packaged-app roles and all non-tech functions go.
 *
 * One definition, two uses: `isTechTitle` (JS, tests, post-filtering) and `TECH_INCLUDE_RE` / `TECH_EXCLUDE_RE`
 * (POSIX-regex strings for PostgREST `imatch`, so counts and paging stay right). Word boundaries are Postgres `\y`.
 * Keep the two in sync by only writing alternations of plain words/phrases here; the JS side converts `\y` to `\b`.
 */

// A title must name an engineering role (engineer / developer / SDE / MTS / architect / ML-AI scientist ...). Topic words
// on their own ("Platform", "Cloud", "Data") are not enough: "Business Analyst - Customer Platform" is not a tech role.
const INCLUDE = [
  "engineer", "engineering manager", "manager,? engineering", "developer", "programmer", "software", "swe", "sde", "sde[- ]?[1-3]", "sdet", "mts",
  "member of (the )?technical staff", "devops", "devsecops", "mlops", "sre", "site reliability", "architect",
  "(data|applied|research|ml|machine learning|ai|computer vision|nlp) scientist", "data science", "research engineer", "machine learning",
  "ml", "ai", "deep learning", "computer vision", "nlp", "llm", "tech(nical)? lead", "dba", "database administrator",
  "pentester", "penetration", "red team",
];

// Always dropped, whatever else the title says.
const EXCLUDE = [
  "product (manager|management|owner|lead|director|operations|analyst|specialist|trainer|support|marketing|design(er)?)",
  "group product", "associate product", "technical product", "program manager", "technical program", "tpm",
  "project (manager|coordinator|lead)", "scrum master", "delivery (manager|lead)", "business develop", "business analyst",
  // low-code / packaged-app roles
  "power (platform|apps|automate|bi)", "sharepoint", "dynamics( 365)?", "low[- ]?code", "no[- ]?code", "rpa", "uipath",
  "blue prism", "salesforce", "servicenow", "sap", "workday (integration|hcm|financials)", "oracle (ebs|apps|fusion|hcm)",
  "tableau", "qlik", "pega", "appian", "outsystems", "mendix", "guidewire",
  // non-tech roles
  "technical writ", "writer", "copywrit", "journalist", "recruit", "talent", "sourcer", "human resources",
  "people (partner|operations|ops)", "account (executive|manager)", "customer success", "customer support",
  "support (specialist|representative|agent|engineer)", "help ?desk", "seo", "social media", "community manager",
  "designer", "ux writer", "counsel", "paralegal", "accountant", "receptionist", "administrative", "executive assistant",
  "office manager", "teacher", "tutor", "instructor", "trainer", "nurse", "mechanical", "civil", "chemical", "electrical",
  "hvac", "structural", "field (service|engineer|technician)", "technician", "process engineer", "construction",
  "sales engineer", "pre-?sales", "solutions? consultant", "implementation (specialist|consultant|engineer)",
  "technical (support|account|recruiter|marketing)", "marketing engineer", "operations (associate|coordinator)", "driver",
  "mechanic", "welder", "electrician", "desktop support", "it support", "network support", "customer engineer",
  "prompt engineer", "annotator", "data entry", "platform support",
];

// Business-context words: they drop a title only when it has no clear software-role word ("Software Development
// Engineer II, Tax Services" stays, "Tax Analyst" goes).
const SOFT = [
  "analyst", "consultant", "sales", "marketing", "tax", "pharma", "clinical", "content", "editor", "legal", "finance",
  "accounting", "payroll", "audit(or)?", "compliance", "procurement", "supply chain", "logistics", "warehouse",
  "facilities", "brand", "manufacturing", "industrial", "maintenance", "hr",
];
const STRONG = [
  "software", "sde", "sde[- ]?[1-3]", "swe", "sdet", "developer", "programmer", "full[- ]?stack", "back[- ]?end",
  "front[- ]?end", "data engineer", "(ml|machine learning|ai) engineer", "devops", "sre", "site reliability", "mts",
  "member of (the )?technical staff",
];


// Stems match as word prefixes ("cyber" -> Cybersecurity, "recruit" -> Recruiter); everything else is a whole word/phrase.
const STEMS = ["penetration", "recruit", "copywrit", "technical writ", "sourcer", "journalist", "paralegal"];
const alt = (list) => {
  const stems = list.filter((w) => STEMS.includes(w));
  const words = list.filter((w) => !STEMS.includes(w));
  return `\\y(${stems.join("|")})|\\y(${words.join("|")})\\y`;
};
export const TECH_INCLUDE_RE = alt(INCLUDE);
const words = (list) => `\\y(${list.join("|")})\\y`;
// one regex for "excluded": a hard exclusion, or a soft one in a title with no strong software word (lookahead works
// in both Postgres ARE and JS)
export const TECH_EXCLUDE_RE = `${alt(EXCLUDE)}|^(?!.*${words(STRONG)}).*${words(SOFT)}`;

const toJs = (s) => new RegExp(s.replace(/\\y/g, "\\b"), "i");
const incJs = toJs(TECH_INCLUDE_RE);
const excJs = toJs(TECH_EXCLUDE_RE);

// "Security Engineer", "SRE" and "Product Security Engineer" must survive the exclusion list ("product (specialist...)").
// A tech-role title that also contains an excluded word is still dropped; the exclusions are chosen to be unambiguous.
export function isTechTitle(title) {
  const t = String(title || "").trim();
  if (!t) return false;
  return incJs.test(t) && !excJs.test(t);
}

/** Apply the tech filter to a postgrest-js query builder on the `title` column. */
export function applyTechTitleFilter(q) {
  return q.filter("title", "imatch", TECH_INCLUDE_RE).not("title", "imatch", TECH_EXCLUDE_RE);
}
