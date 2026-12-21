import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCompany, matchRank } from "../lib/companyNormalize.js";
import { createReferralCompanies } from "../lib/referralCompanies.js";

test("normalizeCompany strips suffixes and punctuation", () => {
  const eq = (a, b) => assert.equal(normalizeCompany(a), b, a);
  eq("Google", "google");
  eq("Google LLC", "google");
  eq("  google, inc. ", "google");
  eq("Infosys Pvt. Ltd.", "infosys");
  eq("Tata Consultancy Services Private Limited", "tata consultancy services");
  eq("Amazon.com, Inc.", "amazon");
  eq("Zoho Technologies Pvt Ltd", "zoho");
  eq("SAP SE", "sap se");
  eq("Siemens AG", "siemens");
  eq("The Walt Disney Company", "walt disney");
  eq("AT&T", "at and t");
  eq("Nestlé S.A.", "nestle");
  eq("Co", "co");
  eq("", "");
  eq(null, "");
  assert.equal(normalizeCompany("Microsoft Corporation"), normalizeCompany("microsoft corp."));
});

test("matchRank orders exact < prefix < word-prefix < contains", () => {
  assert.equal(matchRank("Google LLC", "google"), 0);
  assert.equal(matchRank("Googleplex", "google"), 1);
  assert.equal(matchRank("Alpha Google Labs", "goo"), 2);
  assert.equal(matchRank("Bigoogle", "goog"), 3);
  assert.equal(matchRank("Meta", "google"), 9);
});

// Fake PostgREST-ish clients for the search/merge/count logic.
function fakeQuery(rows) {
  const q = {
    _rows: rows, _filters: [],
    select() { return q; }, order() { return q; }, not() { return q; }, eq(col, v) { q._filters.push((r) => r[col] === v); return q; },
    range(a, b) { q._range = [a, b]; return q; },
    limit(n) { q._limit = n; return q; },
    ilike(col, pat) {
      const re = new RegExp("^" + pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i");
      q._filters.push((r) => re.test(String(r[col] || ""))); return q;
    },
    then(res, rej) {
      let out = q._rows.filter((r) => q._filters.every((f) => f(r)));
      if (q._range) out = out.slice(q._range[0], q._range[1] + 1);
      if (q._limit) out = out.slice(0, q._limit);
      return Promise.resolve({ data: out, error: null }).then(res, rej);
    },
  };
  return q;
}

test("searchCompanies merges crawler + profiles with normalized referrer counts", async () => {
  const profiles = [
    { id: "u1", company: "Google LLC", company_verified: true, receive_referral_notifications: true },
    { id: "u2", company: "google", company_verified: false, receive_referral_notifications: true },
    { id: "u3", company: "Googly Eyes", company_verified: false, receive_referral_notifications: false },
  ];
  const companies = [
    { name: "Google", logo_url: "https://logo.example/g.png", icon_url: null },
    { name: "Goodyear", logo_url: null, icon_url: null },
  ];
  const supabaseAdmin = { from: () => fakeQuery(profiles) };
  const jobsDb = () => ({ from: () => fakeQuery(companies) });
  const store = new Map();
  const cached = async (k, _t, fn) => (store.has(k) ? store.get(k) : (store.set(k, await fn()), store.get(k)));
  const invalidate = (p) => { for (const k of [...store.keys()]) if (k.startsWith(p)) store.delete(k); };
  const rc = createReferralCompanies({ supabaseAdmin, jobsDb, cached, invalidate });

  const out = await rc.searchCompanies("goo");
  const g = out.companies.find((c) => c.key === "google");
  assert.ok(g, "google present");
  assert.equal(g.name, "Google");
  assert.equal(g.logo_url, "https://logo.example/g.png");
  assert.equal(g.referrers, 2);
  assert.equal(out.companies.filter((c) => c.key === "google").length, 1, "deduped");
  assert.ok(out.companies.some((c) => c.name === "Goodyear" && c.referrers === 0));
  assert.ok(out.companies.some((c) => c.name === "Googly Eyes" && c.referrers === 0));

  const exact = await rc.searchCompanies("Google Inc");
  assert.equal(exact.exact.referrers, 2);

  const r = await rc.referrersFor("GOOGLE, LLC", { excludeUserId: "u1" });
  assert.equal(r.count, 1);
  assert.equal(r.verified, 0);
  const none = await rc.referrersFor("Goodyear", { fresh: true });
  assert.equal(none.count, 0);
});
