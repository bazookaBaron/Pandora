// In-memory jobs feed for GET /api/jobs.
//
// The board only serves open, US/India, tech-titled postings posted in the last
// JOBS_MAX_AGE_DAYS (1 by default), so the whole eligible set is a few thousand
// rows. Instead of pulling a 1,000-row pool from Postgres for every new filter
// combination and spacing it in JS, the server loads that set once (paged, in
// DB order posted_at DESC, id DESC) and rebuilds it every few minutes in the
// background. A request then filters the snapshot in memory and builds the same
// spaced feed the old pool code built (weighted merge + strict spacing over the
// first `pool` rows, then 100-row spaced chunks), memoised per filter set for
// the snapshot's lifetime. Paging is an array slice.
//
// Only free-text search still asks the database (for matching ids), because it
// relies on search_tsv; the result is cached per search string.
//
// Pure apart from the injected loader, so it can be unit-tested without a DB.

import { feedWindow, spaceByCompany } from "./jobsFeed.js";

// company filter: company_slug ILIKE %x% with spaces/hyphens as wildcards.
// location filter: location ILIKE %x% with spaces as wildcards. Built once per
// request as RegExps that mirror those ILIKE patterns.
const likeSafe = (s) => String(s).replace(/[%_,()*]/g, " ");
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function ilikeRe(core, sep) {
  const parts = core.split(sep).filter(Boolean).map(reEscape);
  return new RegExp(parts.join(".*"), "i");
}
export function companyMatcher(company) {
  const core = likeSafe(company).trim();
  if (!core) return null;
  const re = ilikeRe(core, /[\s-]+/);
  return (slug) => re.test(slug || "");
}
export function locationMatcher(locations) {
  const res = locations
    .map((l) => likeSafe(l).trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .map((core) => ilikeRe(core, / /));
  if (!res.length) return null;
  return (loc) => res.some((re) => re.test(loc || ""));
}

// f: { search, company, locations[], locationType, source, seniority,
//      postedWithinDays, country, companyType, sort }
// Stable key for memoising one filter set's feed (page and plan excluded).
export function filterKey(f) {
  return JSON.stringify([
    f.search || "", f.company || "", (f.locations || []).join("\u0001"), f.locationType || "",
    f.source || "", f.seniority || "", f.postedWithinDays || 0, f.country || "", f.companyType || "", f.sort || "newest",
  ]);
}

// rows are in DB order. searchIds: Set of ids matching f.search (or null).
export function filterRows(rows, f, { companyTypeMap, searchIds, maxAgeISO, nowMs = Date.now(), countries }) {
  const byCompany = f.company ? companyMatcher(f.company) : null;
  const byLocation = f.locations && f.locations.length ? locationMatcher(f.locations) : null;
  const postedCutoff = f.postedWithinDays > 0 ? new Date(nowMs - f.postedWithinDays * 86400000).toISOString() : "";
  const out = [];
  for (const r of rows) {
    if (maxAgeISO && !(r.posted_at && r.posted_at >= maxAgeISO)) continue;
    if (f.country ? r.country !== f.country : countries && !countries.includes(r.country)) continue;
    if (searchIds && !searchIds.has(r.id)) continue;
    if (byCompany && !byCompany(r.company_slug)) continue;
    if (byLocation && !byLocation(r.location)) continue;
    if (f.locationType && r.location_type !== f.locationType) continue;
    if (f.source && r.source !== f.source) continue;
    if (f.seniority && r.seniority !== undefined && r.seniority !== f.seniority) continue;
    if (postedCutoff && !(r.posted_at && r.posted_at >= postedCutoff)) continue;
    if (f.companyType && (companyTypeMap?.get(r.company_slug) || "unknown") !== f.companyType) continue;
    out.push(r);
  }
  return out;
}

const cmpId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Sorted copy for the non-default sorts. Input is posted_at DESC, id DESC.
export function sortRows(rows, sort) {
  if (sort === "oldest") return rows.slice().reverse();
  if (sort === "company") {
    // ORDER BY company_slug ASC (nulls last), posted_at DESC — id DESC breaks ties
    return rows.slice().sort((a, b) => {
      const ca = a.company_slug, cb = b.company_slug;
      if (ca !== cb) {
        if (ca == null) return 1;
        if (cb == null) return -1;
        return ca < cb ? -1 : 1;
      }
      const pa = a.posted_at || "", pb = b.posted_at || "";
      if (pa !== pb) return pa < pb ? 1 : -1;
      return -cmpId(a, b);
    });
  }
  return rows;
}

// The feed for one filter set, same semantics as the old pool code:
//  newest/oldest: [spaced pool of the first `pool` rows] + [rest, spaced in chunks]
//    (newest also runs the weighted strata merge over the pool first)
//  company: plain sorted order, no spacing.
//  mergeAll: run the weighted merge over the WHOLE filtered set (not just the
//    pool) so the mix holds on every page — otherwise, if one stratum (e.g. a
//    country) crawled most recently, the newest `pool` rows can be all one
//    stratum and the merge has nothing to mix. The rows past the pool then
//    come from the merged order too.
// Returns { spaced, rest, count, spread }.
export function buildFeed(filtered, { sort, pool, gap, weightFn, mergeFn, mergeAll = false }) {
  let ordered = sortRows(filtered, sort);
  const spread = sort === "newest" || sort === "oldest";
  if (!spread) return { spaced: ordered, rest: [], count: ordered.length, spread };
  const weighted = sort === "newest" && weightFn && mergeFn;
  if (weighted && mergeAll) ordered = mergeFn(ordered, weightFn);
  const head = ordered.slice(0, pool);
  const merged = weighted && !mergeAll ? mergeFn(head, weightFn) : head;
  const full = ordered.length >= pool;
  return {
    spaced: spaceByCompany(merged, gap, full),
    rest: ordered, // feedWindow reads rows from offset `pool` on
    count: full ? ordered.length : Math.min(ordered.length, pool),
    spread,
  };
}

// Rows [from, to] (inclusive) of a built feed.
export async function feedPage(feed, { from, to, pool, gap }) {
  if (!feed.spread) return { rows: feed.spaced.slice(from, to + 1), count: feed.count };
  return feedWindow({
    spaced: feed.spaced,
    dbCount: feed.count,
    pool,
    gap,
    from,
    to,
    fetchDb: async (off, n) => feed.rest.slice(off, off + n),
  });
}

// Background-refreshed snapshot holder. `load()` -> { rows, ...extra }.
// get(): the current snapshot (awaits the first build; never blocks on a
// refresh once one exists). A failed refresh keeps the previous snapshot.
export function createSnapshotStore({ load, refreshMs, maxFeeds = 300, log = () => {} }) {
  let snap = null;
  let inflight = null;
  let lastError = null;
  let failedAt = 0;

  const build = () => {
    if (inflight) return inflight;
    const t0 = Date.now();
    inflight = (async () => {
      try {
        const data = await load();
        snap = { ...data, builtAt: Date.now(), feeds: new Map() };
        lastError = null;
        log(`[jobs] snapshot built rows=${data.rows.length} in ${Date.now() - t0}ms`);
        return snap;
      } catch (e) {
        lastError = e;
        failedAt = Date.now();
        throw e;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  return {
    async get() {
      if (snap) {
        if (Date.now() - snap.builtAt > refreshMs) build().catch(() => {});
        return snap;
      }
      // No snapshot yet: don't hammer a failing loader on every request.
      if (lastError && Date.now() - failedAt < 30_000) throw lastError;
      return build();
    },
    refresh: () => build(),
    peek: () => snap,
    // Memoise a feed on the current snapshot (cleared when a new one lands).
    feed(s, key, make) {
      let v = s.feeds.get(key);
      if (!v) {
        v = make();
        if (s.feeds.size >= maxFeeds) s.feeds.delete(s.feeds.keys().next().value);
        s.feeds.set(key, v);
      }
      return v;
    },
  };
}
