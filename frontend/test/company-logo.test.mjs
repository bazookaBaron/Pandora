import test from "node:test";
import assert from "node:assert/strict";
import { companyLogoFields, safeHttpUrl } from "../lib/companyLogo.js";
import { logoSources, lookupMappedDomain } from "../src/lib/companyLogo.js";

test("server: the square icon first, then the logo; the domain comes from domain, then website, never from a job board", () => {
  assert.deepEqual(companyLogoFields({ logo_url: "https://a/l.svg", icon_url: "https://a/i.webp", domain: "Acme.com" }),
    { companyLogo: "https://a/i.webp", companyDomain: "acme.com" });
  assert.equal(companyLogoFields({ logo_url: "https://a/l.svg" }).companyLogo, "https://a/l.svg");
  assert.equal(companyLogoFields({ domain: "", website: "https://www.acme.co.uk/about" }).companyDomain, "acme.co.uk");
  assert.equal(companyLogoFields({ domain: "jobs.lever.co", website: "https://boards.greenhouse.io/acme" }).companyDomain, "");
  assert.deepEqual(companyLogoFields(undefined), { companyLogo: "", companyDomain: "" });
});

test("server: non-http logo urls are dropped", () => {
  assert.equal(safeHttpUrl("javascript:alert(1)"), "");
  assert.equal(companyLogoFields({ logo_url: "data:image/png;base64,xx", icon_url: "https://a/i.png" }).companyLogo, "https://a/i.png");
});

test("client: domain map lookup is case-insensitive and works by slug", () => {
  assert.equal(lookupMappedDomain("google", null), "google.com");
  assert.equal(lookupMappedDomain("GOOGLE", null), "google.com");
  assert.equal(lookupMappedDomain("whatever", "google"), "google.com");
  assert.equal(lookupMappedDomain("Nope Corp 123", "nope-corp-123"), null);
});

test("client: logo, then the favicon through our server; the built-in list only without a domain", () => {
  assert.deepEqual(logoSources({ logo: "https://cdn/x.svg", domain: "foo.com", name: "Google" }), ["https://cdn/x.svg", "/api/company-icon/foo.com"]);
  assert.deepEqual(logoSources({ name: "Google" }), ["/api/company-icon/google.com"]);
  assert.deepEqual(logoSources({ name: "Nope Corp 123" }), []); // -> letter tile
  assert.equal(logoSources({ logo: "javascript:x" }).length, 0);
});
