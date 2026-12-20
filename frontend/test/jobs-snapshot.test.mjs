import test from "node:test";
import assert from "node:assert/strict";
import { spaceByCompany, feedWindow } from "../lib/jobsFeed.js";
import { filterRows, buildFeed, feedPage, filterKey, createSnapshotStore, companyMatcher, locationMatcher } from "../lib/jobsSnapshot.js";

const GAP = 8, POOL = 60;
const iso = (minAgo) => new Date(Date.UTC(2026, 0, 2) - minAgo * 60000).toISOString();
// DB order: posted_at DESC, id DESC. 300 rows, 12 companies, bunched in blocks of 5.
const ROWS = Array.from({ length: 300 }, (_, i) => ({
  id: 1000 - i,
  company_slug: "co-" + (Math.floor(i / 5) % 12),
  posted_at: iso(i),
  country: i % 3 === 0 ? "US" : "IN",
  location: i % 2 ? "Bengaluru, Karnataka, India" : "New York, NY",
  location_type: i % 4 === 0 ? "remote" : "onsite",
  source: i % 2 ? "greenhouse" : "lever",
  seniority: i % 5 === 0 ? "senior" : "mid",
}));
const opts = { countries: ["US", "IN"] };

test("newest/oldest feed matches the old pool + DB-window semantics", async () => {
  for (const sort of ["newest", "oldest"]) {
    const ordered = sort === "oldest" ? ROWS.slice().reverse() : ROWS;
    const oldSpaced = spaceByCompany(ordered.slice(0, POOL), GAP, true);
    const feed = buildFeed(filterRows(ROWS, { sort }, opts), { sort, pool: POOL, gap: GAP });
    assert.deepEqual(feed.spaced, oldSpaced);
    for (const [from, to] of [[0, 19], [40, 79], [100, 139], [260, 299]]) {
      const want = await feedWindow({
        spaced: oldSpaced, dbCount: ROWS.length, pool: POOL, gap: GAP, from, to,
        fetchDb: async (off, n) => ordered.slice(off, off + n),
      });
      assert.deepEqual(await feedPage(feed, { from, to, pool: POOL, gap: GAP }), want, `${sort} ${from}-${to}`);
    }
  }
});

test("newest runs the weighted merge over the pool only", () => {
  let seen = 0;
  const feed = buildFeed(ROWS, {
    sort: "newest", pool: POOL, gap: GAP,
    weightFn: () => ({ key: "x", weight: 1 }),
    mergeFn: (rows) => { seen = rows.length; return rows.slice().reverse(); },
  });
  assert.equal(seen, POOL);
  assert.deepEqual(feed.spaced, spaceByCompany(ROWS.slice(0, POOL).reverse(), GAP, true));
});

test("mergeAll mixes strata across the whole feed, not just the pool", async () => {
  // Newest 200 rows all US, then 100 IN: a pool-only merge would show no IN on page 1.
  const rows = ROWS.map((r, i) => ({ ...r, country: i < 200 ? "US" : "IN" }));
  const weightFn = (r) => ({ key: r.country, weight: 0.5 });
  const merge = (rs, fn) => {
    const g = { US: [], IN: [] };
    for (const r of rs) g[fn(r).key].push(r);
    const out = [];
    while (g.US.length || g.IN.length) { if (g.US.length) out.push(g.US.shift()); if (g.IN.length) out.push(g.IN.shift()); }
    return out;
  };
  const feed = buildFeed(rows, { sort: "newest", pool: POOL, gap: GAP, weightFn, mergeFn: merge, mergeAll: true });
  const page1 = (await feedPage(feed, { from: 0, to: 19, pool: POOL, gap: GAP })).rows;
  assert.ok(page1.some((r) => r.country === "IN") && page1.some((r) => r.country === "US"));
  assert.equal(feed.rest.length, rows.length);
  const poolOnly = buildFeed(rows, { sort: "newest", pool: POOL, gap: GAP, weightFn, mergeFn: merge });
  assert.ok(poolOnly.spaced.every((r) => r.country === "US"));
});

test("a small filtered set keeps every row (non-strict)", async () => {
  const f = { company: "co 3" };
  const rows = filterRows(ROWS, f, opts);
  assert.ok(rows.length > 0 && rows.length < POOL);
  const feed = buildFeed(rows, { sort: "newest", pool: POOL, gap: GAP });
  assert.equal(feed.count, rows.length);
  assert.equal((await feedPage(feed, { from: 0, to: 99, pool: POOL, gap: GAP })).rows.length, rows.length);
});

test("company sort: slug asc, posted_at desc, no spacing", async () => {
  const feed = buildFeed(ROWS, { sort: "company", pool: POOL, gap: GAP });
  const { rows } = await feedPage(feed, { from: 0, to: 299, pool: POOL, gap: GAP });
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    assert.ok(a.company_slug < b.company_slug || (a.company_slug === b.company_slug && a.posted_at >= b.posted_at));
  }
});

test("filters mirror the DB filters", () => {
  const ctm = new Map([["co-1", "product"]]);
  const searchIds = new Set(ROWS.filter((r) => r.id % 2 === 0).map((r) => r.id));
  const f = {
    company: "", locations: ["Bengaluru"], locationType: "onsite", source: "greenhouse",
    seniority: "mid", country: "IN", companyType: "product",
  };
  const got = filterRows(ROWS, { ...f, search: "x" }, { ...opts, companyTypeMap: ctm, searchIds });
  const want = ROWS.filter((r) => searchIds.has(r.id) && r.location.includes("Bengaluru") && r.location_type === "onsite" &&
    r.source === "greenhouse" && r.seniority === "mid" && r.country === "IN" && r.company_slug === "co-1");
  assert.deepEqual(got, want);
  // max age and posted_within cut by posted_at
  assert.equal(filterRows(ROWS, {}, { ...opts, maxAgeISO: iso(9) }).length, 10);
  assert.equal(filterRows(ROWS, { postedWithinDays: 1 }, { ...opts, nowMs: Date.parse(iso(-1440 + 4)) }).length, 5);
});

test("ILIKE-style matchers", () => {
  assert.ok(companyMatcher("Jane Street")("jane-street"));
  assert.ok(!companyMatcher("Jane Street")("acme"));
  assert.ok(locationMatcher(["Bengaluru, Karnataka"])("Bengaluru, Karnataka, India"));
  assert.ok(locationMatcher(["new york", "pune"])("New York, NY"));
  assert.ok(!locationMatcher(["pune"])("New York, NY"));
  assert.equal(companyMatcher("  "), null);
});

test("filterKey ignores page, differs by filter", () => {
  assert.equal(filterKey({ sort: "newest" }), filterKey({}));
  assert.notEqual(filterKey({ company: "a" }), filterKey({ company: "b" }));
});

test("snapshot store: first get awaits, later gets return stale and refresh in background", async () => {
  let n = 0;
  const store = createSnapshotStore({ load: async () => ({ rows: [{ id: ++n }] }), refreshMs: 0 });
  const a = await store.get();
  assert.equal(a.rows[0].id, 1);
  const b = await store.get(); // stale -> returns current, triggers refresh
  assert.equal(b.rows[0].id, 1);
  await store.refresh();
  assert.ok(store.peek().rows[0].id >= 2);
  const s = store.peek();
  let made = 0;
  store.feed(s, "k", () => ++made);
  store.feed(s, "k", () => ++made);
  assert.equal(made, 1);
});

test("snapshot store keeps the old snapshot when a refresh fails", async () => {
  let fail = false;
  const store = createSnapshotStore({ load: async () => { if (fail) throw new Error("db"); return { rows: [] }; }, refreshMs: 1e9 });
  const a = await store.get();
  fail = true;
  await assert.rejects(store.refresh());
  assert.equal(await store.get(), a);
});
