/**
 * Smoke tests for lib/seoHead.js's route classification, evidence gate, and
 * JSON-LD output. Pure functions, no server/DB — fast, no network.
 *
 * Run:  node test/seo-routes.test.mjs
 * Exit: 0 = pass, 1 = fail.
 */
import {
  buildHeadTags,
  classifyRoute,
} from "../lib/seoHead.js";

const BASE = "https://www.vloombox.in";
let failures = 0;

function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures += 1;
    console.error(`FAIL — ${label}\n  expected: ${e}\n  actual:   ${a}`);
  } else {
    console.log(`ok — ${label}`);
  }
}

function ok(label, cond) {
  if (!cond) {
    failures += 1;
    console.error(`FAIL — ${label}`);
  } else {
    console.log(`ok — ${label}`);
  }
}

// ── classifyRoute ────────────────────────────────────────────────
check("landing page is public + indexable", classifyRoute("/"), { kind: "public", key: "landing" });
check("dsa list is public + indexable", classifyRoute("/dsa"), { kind: "public", key: "dsaList" });
check("dsa company page resolves the slug", classifyRoute("/dsa/company/google"), { kind: "public", key: "dsaCompany", slug: "google" });
check("lld problem page resolves the slug", classifyRoute("/lld/rate-limiter"), { kind: "public", key: "lldProblem", slug: "rate-limiter" });
check("hld list is public + indexable", classifyRoute("/hld"), { kind: "public", key: "hldList" });
check("prepare hub is public + indexable", classifyRoute("/prepare"), { kind: "public", key: "prepare" });
check("hld workspace stays noindex (session state, not evergreen content)", classifyRoute("/hld/42"), { kind: "noindex" });
check("removed jobs pages are no longer a public route", classifyRoute("/jobs/company/google"), { kind: "passthrough" });
check("auth stays noindex", classifyRoute("/auth"), { kind: "noindex" });
check("referrals stays noindex", classifyRoute("/referrals"), { kind: "noindex" });
check("unknown route passes through unmodified", classifyRoute("/some/unknown/path"), { kind: "passthrough" });

const prepareTags = buildHeadTags({ key: "prepare", base: BASE, path: "/prepare" });
ok("prepare hub has its own canonical", prepareTags.includes(`${BASE}/prepare`));

// ── JSON-LD output ───────────────────────────────────────────────
const faqTags = buildHeadTags({ key: "faq", base: BASE, path: "/faq" });
ok("faq page emits FAQPage JSON-LD", faqTags.includes('"@type":"FAQPage"'));
ok("faq JSON-LD carries real question text", faqTags.includes("How do referrals work?"));

const landingTags = buildHeadTags({ key: "landing", base: BASE, path: "/" });
ok("landing page emits the site-wide entity JSON-LD", landingTags.includes('"@type":"Organization"') && landingTags.includes('"@type":"WebSite"'));
ok("nothing on the landing page promises a jobs board", !/jobs board|live tech jobs/i.test(landingTags));

if (failures > 0) {
  console.error(`\nFAIL — ${failures} assertion(s) failed.`);
  process.exit(1);
}
console.log("\nPASS — all SEO route/schema assertions passed.");
