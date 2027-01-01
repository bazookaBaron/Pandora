// Made-up contacts at the companies of the sample jobs, and stand-ins for the functions of sql/80 (the real ones are tested in test/leads-db.test.mjs).
import { FIELDS, familiesOf } from "../../lib/leads.js";
import { manyJobs, slugify } from "../../test/fixtures/jobsFile.mjs";
import { REAL } from "./real-companies.mjs";

const FIRST = ["Asha", "Daniel", "Priya", "Marta", "Rohan", "Elena", "Sam", "Nikhil", "Julia", "Omar", "Kavitha", "Lukas"];
const LAST = ["Rao", "Smith", "Kulkarni", "Meyer", "Thomas", "Bauer"];
const TITLE = { recruiter: "Recruiter", hr: "HR Manager", hr_head: "Head of HR", campus: "Campus Hiring Lead", other: "Hiring Manager" };
const KIND = ["recruiter", "hr", "recruiter", "hr_head", "campus", "other"];
const regionOf = (c) => (c === "US" || c === "IN" ? c : "EU");
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

const firms = new Map(); // slug|region -> { slug, name, region, hiring }
for (const j of manyJobs(6000)) {
  const region = regionOf(j.country); const k = `${slugify(j.company)}|${region}`;
  if (!firms.has(k)) firms.set(k, { slug: slugify(j.company), name: j.company, region, hiring: {} });
  const f = j.field && familiesOf(j.field)?.[0];
  if (f) firms.get(k).hiring[f] = (firms.get(k).hiring[f] || 0) + 1;
}
["Harbour and Lane", "Sahyadri Care Hospital of the Western Ghats and Konkan Coast", "Quiet Mills"].forEach((name) => firms.set(`${slugify(name)}|IN`, { slug: slugify(name), name, region: "IN", hiring: {} }));

const PEOPLE = [];
// real names with a made-up shared mailbox only
if (process.env.SAMPLE_REAL === "1") REAL.forEach(({ company }, i) => PEOPLE.push({ id: PEOPLE.length + 1, c: { slug: slugify(company), name: company, region: "IN", hiring: { finance: 500 - i } }, type: "shared", email: `careers@${slugify(company)}.example`, country: "IN", country_basis: "contact", source: "website", seen_at: day(3), has_linkedin: false, fields: ["finance"], fields_basis: "company", name: null, title: null }));
[...firms.values()].forEach((c, i) => {
  if (i % 4 === 3) return; // no contact found
  const fams = Object.keys(c.hiring); const all = Object.keys(FIELDS);
  const add = (x) => PEOPLE.push({ id: PEOPLE.length + 1, c, country: c.region, country_basis: "contact", source: ["website", "advert", "lca"][PEOPLE.length % 3], seen_at: day((PEOPLE.length * 7) % 60), has_linkedin: false, fields: [], fields_basis: null, name: null, title: null, ...x });
  if (i % 7) add({ type: "shared", email: `${i % 2 ? "careers" : "jobs"}@${c.slug}.example`, ...(fams.length && i % 3 ? { fields: fams, fields_basis: "company" } : {}) });
  if (c.region === "EU") return;
  for (let n = 0; n < [1, 3, 0, 2, 1, 6][i % 6]; n++) {
    const type = KIND[(i + n) % KIND.length]; const first = FIRST[(i * 5 + n) % FIRST.length]; const last = LAST[(i + n) % LAST.length];
    add({ type, name: `${first} ${last}`, title: TITLE[type], email: (i + n) % 5 ? `${first}.${last}@${c.slug}.example`.toLowerCase() : null, has_linkedin: (i + n) % 5 === 0 || n % 2 === 1,
      fields: fams.length ? [fams[n % fams.length]] : [all[(i + n) % all.length]], fields_basis: n % 4 === 3 ? "company" : "contact", country_basis: n % 4 === 2 ? "company" : "contact" });
  }
});

// every kind of crawler.company_pay_shown, and professions without a figure
const payOf = (c, a) => Object.keys(c.hiring).filter((f) => !a.p_families || a.p_families.includes(f)).flatMap((f, i) => {
  const s = (c.slug.length + i * 3) % 5; if (s === 4) return [];
  const [currency, base] = { IN: ["INR", 900000], US: ["USD", 78000], EU: ["EUR", 46000] }[c.region]; const low = base + (c.slug.length * 7 + i * 5) % 9 * base / 10; const samples = 3 + (c.slug.length + i) % 12;
  const kind = s === 1 && c.region !== "US" ? "reported" : ["advert", "filing", "estimate", "estimate"][s]; const high = kind === "advert" && samples < 6 ? low : low * 1.5;
  return [{ field: f, country: c.region, currency, low, typical: (low + high) / 2, high, kind, is_range: high > low, samples, as_of: day(20),
    label: { advert: `Stated in ${samples} job adverts`, filing: `From ${samples} US visa filings`, reported: `Average reported by ${samples} people`, estimate: `Estimate from ${samples} similar companies` }[kind] }];
});

const shown = new Set([2]);
const jobsOf = (p, a) => Object.entries(p.c.hiring).filter(([f]) => !a.p_families || a.p_families.includes(f)).reduce((n, [, x]) => n + x, 0);
const rowsOf = (a) => PEOPLE.filter((p) => (!a.p_families || a.p_families.some((f) => p.fields.includes(f)))
  && (!a.p_company || (a.p_company[0] === "=" ? p.c.slug === a.p_company.slice(1) : p.c.name.toLowerCase().includes(a.p_company.toLowerCase())))
  && (!a.p_country || p.country === a.p_country) && (!a.p_type || p.type === a.p_type) && ((a.p_open ?? null) === null || jobsOf(p, a) > 0 === a.p_open)
  && (!a.p_role || p.title?.toLowerCase().includes(a.p_role.toLowerCase()) || (a.p_role_families || []).some((f) => p.fields.includes(f))));
const tally = (rows, of) => { const m = new Map(); for (const r of rows) for (const k of [of(r)].flat()) m.set(k, (m.get(k) || 0) + 1); return [...m].map(([k, n]) => ({ k, n })).sort((x, y) => y.n - x.n); };
const mask = (e) => e && e.replace(/^(.)[^@]*@(.).*\.(\w+)$/, "$1•••@$2•••.$3");

/** extra(): how many more addresses count as opened today (?leads_used=). */
export const leadRpc = (extra = () => 0) => ({
  lead_list: (a) => {
    const rows = rowsOf(a).sort((x, y) => (y.type === "shared") - (x.type === "shared"));
    return { total: rows.length, rows: rows.slice(a.p_offset, a.p_offset + a.p_limit).map((p) => ({
      id: p.id, type: p.type, shared: p.type === "shared", name: p.name && `${p.name.split(" ")[0]} ${p.name.split(" ")[1][0]}.`, title: p.title, company: { slug: p.c.slug, name: p.c.name, logo: null },
      fields: p.fields, fields_basis: p.fields_basis, country: p.country, country_basis: p.country_basis, open_jobs: jobsOf(p, a), has_email: !!p.email, email_hint: mask(p.email), has_linkedin: p.has_linkedin,
      source: p.source, seen_at: p.seen_at, matched: null, revealed: shown.has(p.id), pay: null })) };
  },
  lead_companies: (a) => {
    const by = new Map();
    for (const p of rowsOf(a)) { const e = by.get(p.c.slug) || { c: [], people: [] }; if (!e.c.includes(p.c)) e.c.push(p.c); e.people.push(p); by.set(p.c.slug, e); }
    const rows = [...by].map(([slug, { c, people }]) => {
      const h = {};
      for (const x of c) for (const [k, n] of Object.entries(x.hiring)) if (!a.p_families || a.p_families.includes(k)) h[k] = (h[k] || 0) + n;
      const hiring = Object.entries(h).map(([k, n]) => ({ k, n })).sort((x, y) => y.n - x.n);
      return { slug, name: c[0].name, logo: null, contacts: people.length, shared: people.filter((p) => p.type === "shared").length, open_jobs: hiring.reduce((n, x) => n + x.n, 0), hiring, pay: c.filter((x) => !a.p_country || x.region === a.p_country).flatMap((x) => payOf(x, a)) };
    }).sort((x, y) => (a.p_sort === "name" ? 0 : a.p_sort === "contacts" ? y.contacts - x.contacts : y.open_jobs - x.open_jobs) || x.name.localeCompare(y.name));
    return { total: rows.length, contacts: rowsOf(a).length, rows: rows.slice(a.p_offset, a.p_offset + a.p_limit) };
  },
  lead_facets: (a) => {
    const but = (k) => rowsOf({ ...a, [k]: null }); const rows = rowsOf(a);
    return { total: rows.length, field: tally(but("p_families"), (r) => r.fields), type: tally(but("p_type"), (r) => r.type), country: tally(but("p_country"), (r) => r.country), open_jobs: but("p_open").filter((r) => jobsOf(r, a)).length,
      company: tally(rows, (r) => r.c.slug).slice(0, 20).map((x) => ({ ...x, name: PEOPLE.find((p) => p.c.slug === x.k).c.name })) };
  },
  lead_reveals_today: () => shown.size + extra(),
  lead_reveal: ({ p_contact, p_limit }) => {
    const p = PEOPLE.find((x) => x.id === Number(p_contact)); const used = shown.size + extra();
    if (!p) return { status: "not_found", used };
    if (!shown.has(p.id) && used >= p_limit) return { status: "limit", used };
    shown.add(p.id);
    return { status: "ok", used: shown.size + extra(), contact: { id: p.id, name: p.name, title: p.title, email: p.email, linkedin_url: p.has_linkedin ? "https://www.linkedin.com/in/example" : null, source: p.source, source_url: null, seen_at: p.seen_at } };
  },
});
