// Referral company search + referrer counts.
//
// - Referrer index: every profile with receive_referral_notifications=true and
//   a company, grouped by normalizeCompany(company). Built with a few paged
//   PostgREST reads (1000 rows each) and memoized for 60s, so a search result
//   set of 20 companies costs zero extra queries for its counts.
// - Search: prefix + contains ilike on crawler.company.name (sql/67 adds a
//   trigram index for the contains half), merged with profiles.company values,
//   deduped by normalized name, prefix matches ranked first.
//
// Factory so the server injects its clients/cache (and tests can inject fakes).

import { normalizeCompany, matchRank } from "./companyNormalize.js";
import { safeHttpUrl } from "./companyLogo.js";

const PAGE = 1000;
const MAX_PROFILE_PAGES = 50; // hard ceiling: 50k opted-in profiles
export const REFERRER_INDEX_KEY = "refidx:all";

function escapeLike(s) {
  return String(s == null ? "" : s).replace(/[\\%_]/g, (m) => `\\${m}`);
}

export function createReferralCompanies({ supabaseAdmin, jobsDb, cached, invalidate }) {
  /** key -> { name, count, verified, ids: string[] } */
  async function buildReferrerIndex() {
    const idx = new Map();
    for (let page = 0; page < MAX_PROFILE_PAGES; page++) {
      const from = page * PAGE;
      const { data, error } = await supabaseAdmin
        .from("profiles")
        .select("id, company, company_verified")
        .eq("receive_referral_notifications", true)
        .not("company", "is", null)
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      for (const r of data || []) {
        const name = String(r.company || "").trim();
        const key = normalizeCompany(name);
        if (!key) continue;
        let e = idx.get(key);
        if (!e) { e = { name, count: 0, verified: 0, ids: [], verifiedIds: new Set() }; idx.set(key, e); }
        e.count++;
        e.ids.push(r.id);
        if (r.company_verified) { e.verified++; e.verifiedIds.add(r.id); }
      }
      if (!data || data.length < PAGE) break;
    }
    return idx;
  }

  function referrerIndex({ fresh = false } = {}) {
    if (fresh && invalidate) invalidate(REFERRER_INDEX_KEY);
    return cached(REFERRER_INDEX_KEY, 60_000, buildReferrerIndex);
  }

  /** Opted-in referrers for a company name, excluding `excludeUserId`. */
  async function referrersFor(company, { excludeUserId = null, fresh = false } = {}) {
    const key = normalizeCompany(company);
    if (!key) return { key, count: 0, verified: 0, ids: [], verifiedIds: new Set() };
    const idx = await referrerIndex({ fresh });
    const e = idx.get(key);
    if (!e) return { key, count: 0, verified: 0, ids: [], verifiedIds: new Set() };
    const ids = excludeUserId ? e.ids.filter((id) => id !== excludeUserId) : e.ids.slice();
    const verified = ids.filter((id) => e.verifiedIds.has(id)).length;
    return { key, count: ids.length, verified, ids, verifiedIds: e.verifiedIds };
  }

  let logoColsMissingUntil = 0;
  async function crawlerSearch(pattern, limit) {
    const run = (cols) =>
      jobsDb().from("company").select(cols).ilike("name", pattern).order("name", { ascending: true }).limit(limit);
    if (Date.now() >= logoColsMissingUntil) {
      const { data, error } = await run("name, logo_url, icon_url");
      if (!error) return data || [];
      logoColsMissingUntil = Date.now() + 5 * 60_000; // logo columns not migrated yet
    }
    const { data, error } = await run("name");
    if (error) throw error;
    return data || [];
  }

  async function searchCompanies(rawQ, { limit = 20 } = {}) {
    const q = String(rawQ || "").trim().slice(0, 100);
    const ql = q.toLowerCase();
    return cached(`refcos:${ql}`, 60_000, async () => {
      const idx = await referrerIndex();
      const qkey = normalizeCompany(q);
      const merged = new Map(); // key -> option

      const add = (name, logo, source) => {
        const n = String(name || "").trim();
        const key = normalizeCompany(n);
        if (!key) return;
        const cur = merged.get(key);
        if (cur) {
          if (!cur.logo_url && logo) cur.logo_url = logo;
          if (source === "crawler" && cur.source !== "crawler") { cur.name = n; cur.source = "crawler"; }
          return;
        }
        const e = idx.get(key);
        merged.set(key, {
          key,
          name: n,
          logo_url: logo || null,
          referrers: e ? e.count : 0,
          verified_referrers: e ? e.verified : 0,
          source,
        });
      };

      if (!ql) {
        // No query: companies that actually have referrers, most first.
        const top = [...idx.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, limit);
        for (const [, e] of top) add(e.name, null, "profiles");
        return { query: q, key: "", exact: null, companies: [...merged.values()] };
      }

      const esc = escapeLike(ql);
      const [prefixRows, containsRows, profRows] = await Promise.all([
        // Alphabetical + limit would cut "Google" off behind 20 "Good…" rows, so
        // over-fetch and let matchRank (exact > prefix > shorter) pick the top 20.
        crawlerSearch(`${esc}%`, ql.length < 4 ? 300 : 100),
        ql.length >= 3 ? crawlerSearch(`%${esc}%`, 60) : Promise.resolve([]),
        supabaseAdmin
          .from("profiles")
          .select("company")
          .not("company", "is", null)
          .ilike("company", ql.length >= 2 ? `%${esc}%` : `${esc}%`)
          .limit(200)
          .then(({ data, error }) => { if (error) throw error; return data || []; }),
      ]);
      for (const r of [...prefixRows, ...containsRows]) {
        add(r.name, safeHttpUrl(r.logo_url) || safeHttpUrl(r.icon_url) || null, "crawler");
      }
      for (const r of profRows) add(r.company, null, "profiles");
      // Opted-in companies whose normalized name matches but whose raw text didn't (e.g. "Google LLC" for "google").
      if (qkey) for (const [k, e] of idx) if (k.includes(qkey)) add(e.name, null, "profiles");

      const companies = [...merged.values()]
        .map((o) => ({ o, rank: matchRank(o.name, q) }))
        .filter((x) => x.rank < 9)
        .sort((a, b) =>
          a.rank - b.rank ||
          b.o.referrers - a.o.referrers ||
          a.o.name.length - b.o.name.length ||
          a.o.name.localeCompare(b.o.name))
        .slice(0, limit)
        .map((x) => x.o);

      const e = qkey ? idx.get(qkey) : null;
      return {
        query: q,
        key: qkey,
        exact: qkey ? { key: qkey, referrers: e ? e.count : 0, verified_referrers: e ? e.verified : 0 } : null,
        companies,
      };
    });
  }

  return { referrerIndex, referrersFor, searchCompanies };
}
