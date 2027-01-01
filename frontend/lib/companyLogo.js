// Company logo/domain fields from a crawler.company row (icon_url, logo_url, domain, website).
// Pure helpers so they can be unit-tested without the server.
import { cleanDomain } from "./companySite.js";

const clean = (v) => (typeof v === "string" ? v.trim() : "");

// Only http(s) absolute URLs are surfaced to the client (rendered as <img src>).
export function safeHttpUrl(v) {
  const s = clean(v);
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : "";
}

export function companyLogoFields(meta) {
  const m = meta || {};
  return {
    // the square icon first: logos are often wide word marks, unreadable in a small tile
    companyLogo: safeHttpUrl(m.icon_url) || safeHttpUrl(m.logo_url) || "",
    companyDomain: cleanDomain(m.domain) || cleanDomain(m.website),
  };
}
