// Company-name normalization shared by the referral feature (search, referrer
// counts, request fan-out, giver-side matching). Pure, no deps, unit-tested.
//
//   normalizeCompany("Google LLC")              -> "google"
//   normalizeCompany("Infosys Pvt. Ltd.")       -> "infosys"
//   normalizeCompany("Amazon.com, Inc.")        -> "amazon"
//   normalizeCompany("Tata Consultancy Services Private Limited") -> "tata consultancy services"
//
// Trailing legal/corporate suffixes are stripped repeatedly ("Foo Technologies
// Pvt Ltd" -> "foo"), but never the last remaining token ("Co" stays "co").

const SUFFIXES = new Set([
  "inc", "incorporated", "llc", "llp", "lp", "ltd", "limited", "pvt", "private",
  "corp", "corporation", "co", "company", "gmbh", "plc", "ag", "sa", "bv", "nv",
  "pte", "pty", "srl", "spa", "technologies", "technology",
]);

export function normalizeCompany(input) {
  let s = String(input == null ? "" : input)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (!s) return "";
  s = s.replace(/&/g, " and ");
  s = s.replace(/\b(?:[a-z]\.){2,}/g, (m) => m.replace(/\./g, "")); // "s.a." -> "sa"
  s = s.replace(/\.(com|io|ai|co|in|net|org)\b/g, " ");
  s = s.replace(/[^a-z0-9]+/g, " ").trim();
  if (!s) return "";
  const toks = s.split(" ");
  if (toks.length > 1 && toks[0] === "the") toks.shift();
  while (toks.length > 1 && SUFFIXES.has(toks[toks.length - 1])) toks.pop();
  return toks.join(" ");
}

// Rank helper for the picker: 0 exact, 1 prefix, 2 word-prefix, 3 contains, 9 none.
export function matchRank(name, q) {
  const k = normalizeCompany(name);
  const qk = normalizeCompany(q);
  if (!qk) return 3;
  if (k === qk) return 0;
  if (k.startsWith(qk)) return 1;
  if (k.split(" ").some((w) => w.startsWith(qk))) return 2;
  if (k.includes(qk) || String(name || "").toLowerCase().includes(String(q || "").toLowerCase().trim())) return 3;
  return 9;
}
