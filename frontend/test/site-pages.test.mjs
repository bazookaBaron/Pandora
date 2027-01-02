// The public pages: what they say and where they lead. node --test test/site-pages.test.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { isRetiredPost } from "../lib/blogTopics.js";
import { FAQ_GROUPS, FAQ_ITEMS, VLOOMBOX_BLURB } from "../lib/faq.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const has = (p) => existsSync(new URL(`../${p}`, import.meta.url));

test("every public address has a page of the redesign", () => {
    const routes = read("src/newui/routes.jsx");
    for (const p of ["/pricing", "/blog", "/blog/:slug", "/faq", "/about", "/contact", "/terms", "/privacy", "/refunds", "/legal/privacy", "/legal/terms", "/subscription/success"])
        assert.ok(routes.includes(`path="${p}"`), p);
    for (const p of ["LandingPage", "PricingPage", "LegalPages", "StaticPages"]) assert.ok(!has(`src/pages/${p}.jsx`), p);
});

test("the questions page and the structured data use the same words", () => {
    assert.ok(read("lib/seoHead.js").includes('from "./faq.js"'));
    assert.ok(read("src/newui/pages/Faq.jsx").includes("FAQ_GROUPS"));
    assert.equal(FAQ_ITEMS.length, FAQ_GROUPS.flatMap((g) => g.items).length);
    assert.equal(new Set(FAQ_ITEMS.map((i) => i.q)).size, FAQ_ITEMS.length);
    assert.match(VLOOMBOX_BLURB, /every profession/);
});

test("removed topics are not named on a public page", () => {
    const gone = /\b(DSA|LLD|HLD|leetcode|referrals?|coding (question|interview)s?|system design|tech roles|tech jobs)\b/i;
    const pages = ["Landing", "Pricing", "Blog", "Faq", "About", "Contact", "Legal", "Subscribed"].map((n) => `src/newui/pages/${n}.jsx`);
    for (const f of [...pages, "src/newui/Foot.jsx", "src/lib/brand.js", "lib/faq.js", "index.html", ...readdirSync(new URL("../public", import.meta.url)).filter((n) => /\.(txt|webmanifest|json)$/.test(n)).map((n) => `public/${n}`)])
        assert.doesNotMatch(read(f), gone, f);
});

test("blog posts about removed topics are hidden, the others are not", () => {
    for (const title of ["Top 50 DSA questions", "Low-level design of a parking lot", "How to ask for a referral", "System design interview guide", "LeetCode patterns"])
        assert.equal(isRetiredPost({ slug: "x", title }), true, title);
    assert.equal(isRetiredPost({ slug: "hld-basics", title: "Basics" }), true);
    for (const title of ["A nurse's resume", "How to read a pay range", "Interior design jobs in Pune", "Questions to ask before you accept an offer"])
        assert.equal(isRetiredPost({ slug: "y", title }), false, title);
    assert.equal(isRetiredPost({}), false);
});

test("prices on the public pages come from config/tiers.js", () => {
    for (const n of ["Landing", "Pricing", "About"]) {
        const src = read(`src/newui/pages/${n}.jsx`);
        assert.ok(src.includes("config/tiers.js"), n);
        assert.doesNotMatch(src.replace(/\/\/.*$/gm, ""), /₹[1-9]/, n);
    }
});
