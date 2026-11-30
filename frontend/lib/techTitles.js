/**
 * Tech-roles-only filter for the jobs board: software / SDET / QA automation / security / platform / devops / data / ML /
 * product roles stay; writers, recruiters, sales, marketing, support, non-software engineering etc. go.
 *
 * One definition, two uses: `isTechTitle` (JS, tests, post-filtering) and `TECH_INCLUDE_RE` / `TECH_EXCLUDE_RE`
 * (POSIX-regex strings for PostgREST `imatch`, so counts and paging stay right). Word boundaries are Postgres `\y`.
 * Keep the two in sync by only writing alternations of plain words/phrases here; the JS side converts `\y` to `\b`.
 */

const INCLUDE = [
  "software", "developer", "programmer", "swe", "sde", "sdet", "devops", "devsecops", "sre", "site reliability",
  "platform", "infrastructure", "cloud", "backend", "back-end", "back end", "frontend", "front-end", "front end",
  "full[- ]?stack", "mobile", "android", "ios", "web", "embedded", "firmware", "kernel", "compiler", "systems?",
  "cyber", "security", "infosec", "appsec", "pentest", "penetration", "red team", "blue team", "soc analyst",
  "threat", "vulnerability", "malware", "cryptograph", "iam", "grc",
  "qa", "quality assurance", "test automation", "automation", "test engineer", "quality engineer", "sdet",
  "data (scientist|engineer|analyst|platform|architect|infrastructure)", "analytics engineer", "machine learning",
  "ml", "ai", "applied scientist", "research (engineer|scientist)", "nlp", "llm", "deep learning", "computer vision",
  "dba", "database", "network engineer", "reliability", "observability", "release engineer", "build engineer",
  "architect", "technical program", "tpm", "engineering manager", "solutions? architect",
  "product (manager|management|owner|lead|director|operations)", "group product", "associate product", "technical product",
  "engineer",
];

const EXCLUDE = [
  "technical writ", "content", "writer", "copywrit", "editor", "journalist", "recruit", "talent", "sourcer", "hr",
  "human resources", "people (partner|operations|ops)", "sales", "business development", "account (executive|manager)",
  "customer success", "customer support", "support (specialist|representative|agent)", "help ?desk", "marketing",
  "seo", "social media", "community manager", "brand", "designer", "ux writer", "legal", "counsel", "paralegal",
  "compliance (officer|analyst|manager)", "finance", "accountant", "accounting", "payroll", "tax", "audit(or)?",
  "procurement", "supply chain", "logistics", "warehouse", "facilities", "receptionist", "administrative",
  "executive assistant", "office manager", "intern(ship)? (in )?(marketing|sales|hr)", "teacher", "tutor", "instructor",
  "nurse", "clinical", "pharma", "mechanical", "civil", "chemical", "electrical", "hvac", "structural", "manufacturing",
  "field (service|engineer|technician)", "technician", "process engineer", "industrial", "construction", "maintenance",
  "sales engineer", "pre-?sales", "solutions? consultant", "implementation (specialist|consultant)", "trainer",
  "product marketing", "product design", "product (specialist|trainer|support)", "technical (support|account|recruiter)",
  "project coordinator", "operations (associate|coordinator)", "driver", "mechanic", "welder", "electrician",
];

// Stems match as word prefixes ("cyber" -> Cybersecurity, "recruit" -> Recruiter); everything else is a whole word/phrase.
const STEMS = ["cyber", "cryptograph", "penetration", "recruit", "copywrit", "technical writ", "sourcer", "journalist", "paralegal"];
const alt = (list) => {
  const stems = list.filter((w) => STEMS.includes(w));
  const words = list.filter((w) => !STEMS.includes(w));
  return `\\y(${stems.join("|")})|\\y(${words.join("|")})\\y`;
};
export const TECH_INCLUDE_RE = alt(INCLUDE);
export const TECH_EXCLUDE_RE = alt(EXCLUDE);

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
