# Jobs indexes: owned by the job-crawler repo

The `crawler.job_posting` and `crawler.company` tables are **owned by a separate
repository**, the job crawler:

- GitHub: `bazookaBaron/JobCrawler`
- Local path: `C:\Users\debna\Downloads\job-crawler`
- Schema file: `crawler/src/pgpipe/schema.sql`

That project owns the `crawler` schema, its migrations and its DDL. The Vloombox
app only *reads* those tables (Supabase / PostgREST) for the `/api/jobs/*`
routes. Indexes the app needs go into the crawler's `schema.sql`.
`crawler_job_posting_indexes.sql` in this folder holds the ones still missing,
ready to run by hand.

## How the app reads the table (December 2026)

- **`/api/jobs`** reads from an in-memory snapshot in `server.js`
  (`lib/jobsSnapshot.js`). Every 3 minutes (`JOBS_SNAPSHOT_REFRESH_MS`) the
  server loads the whole eligible set in pages of 1,000 by id:
  `WHERE status='open' AND posted_at >= <cutoff> AND country IN ('US','IN') AND title ~* <tech> ORDER BY id DESC`.
  Filters, sorting, company spacing and paging run in memory. Only a free-text
  search goes to the DB (`search_tsv` / `title ILIKE`, ids only, cached 3 min).
  If the snapshot can't be built, the route falls back to the old per-request
  DB query (1,000-row pool), which uses all the indexes below.
- **`/api/jobs/facets`** reads up to 2,500 values per field
  (`company_slug` / `location` / `title`) over the open, in-window set, once per
  10 minutes.
- **`/api/jobs/company/:slug`**: `company_slug = $1 AND status='open' ORDER BY posted_at DESC`.

## Already in the crawler `schema.sql`

| Index | Serves |
|-------|--------|
| `job_posting_posted_at_idx (posted_at DESC, id DESC) WHERE status='open'` | snapshot load, default feed order, every `posted_at >= cutoff` read |
| `job_posting_search_idx` GIN on `search_tsv` | free-text search |
| `job_posting_country_idx (country) WHERE status='open'` | `country IN ('US','IN')` |
| `job_posting_open_source_idx (source) WHERE status='open' AND source IS NOT NULL` | source facet |
| `job_posting_*_trgm_idx` GIN trigram on `company_slug`, `location`, `title` | `ILIKE '%…%'` filters and facets |
| `job_posting_first_seen_idx (company_slug, first_seen_at DESC)` | crawler/SEO freshness, subscription notifications |

## Missing: apply `crawler_job_posting_indexes.sql`

| Index | Serves |
|-------|--------|
| `job_posting_open_company_posted_idx (company_slug, posted_at DESC, id DESC) WHERE status='open'` | "By company" sort and `/api/jobs/company/:slug` |
| `job_posting_open_seniority_idx (seniority, posted_at DESC, id DESC) WHERE status='open'` | seniority filter |
| `job_posting_open_location_type_idx (location_type, posted_at DESC, id DESC) WHERE status='open'` | work-type filter |
| `job_posting_open_employment_type_idx (employment_type, posted_at DESC, id DESC) WHERE status='open'` | employment-type filter |

These matter most for the DB fallback path and the company hub page; the
snapshot path only needs `job_posting_posted_at_idx`.

## Notes

- Run each `CREATE INDEX CONCURRENTLY` on its own (it cannot run inside a
  transaction block), then check `pg_index.indisvalid`.
- The old advice for a `first_seen_at`-ordered listing index is obsolete: the
  feed is ordered by `posted_at`.
- `/api/jobs` totals are now exact counts from the snapshot. The DB fallback
  still uses `count=estimated`.
- `company.slug` is the primary key, so `company WHERE slug IN (…)` lookups
  are covered.
