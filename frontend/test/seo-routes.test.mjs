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
for (const p of ["/prepare", "/dsa", "/dsa/company/google", "/lld", "/lld/rate-limiter", "/hld", "/hld/42", "/interview", "/referrals"])
  check(`${p} was removed: no page of its own`, classifyRoute(p), { kind: "passthrough" });
check("removed jobs pages are no longer a public route", classifyRoute("/jobs/company/google"), { kind: "passthrough" });
check("auth stays noindex", classifyRoute("/auth"), { kind: "noindex" });
check("unknown route passes through unmodified", classifyRoute("/some/unknown/path"), { kind: "passthrough" });

// ── JSON-LD output ───────────────────────────────────────────────
const faqTags = buildHeadTags({ key: "faq", base: BASE, path: "/faq" });
ok("faq page emits FAQPage JSON-LD", faqTags.includes('"@type":"FAQPage"'));
ok("faq JSON-LD carries real question text", faqTags.includes("Who can see my r\u00e9sum\u00e9?"));

const landingTags = buildHeadTags({ key: "landing", base: BASE, path: "/" });
ok("landing page emits the site-wide entity JSON-LD", landingTags.includes('"@type":"Organization"') && landingTags.includes('"@type":"WebSite"'));
ok("nothing on the landing page promises a jobs board", !/jobs board|live tech jobs/i.test(landingTags));

const gone = /referral|interview prep|interview question|\bDSA\b|\bLLD\b|\bHLD\b|system design|low-level design/i;
for (const [key, path] of [["landing", "/"], ["pricing", "/pricing"], ["faq", "/faq"], ["about", "/about"], ["optimizer", "/optimizer"], ["blogList", "/blog"]])
  ok(`${key} head does not sell what was removed`, !gone.test(buildHeadTags({ key, base: BASE, path })));

if (failures > 0) {
  console.error(`\nFAIL — ${failures} assertion(s) failed.`);
  process.exit(1);
}
console.log("\nPASS — all SEO route/schema assertions passed.");
