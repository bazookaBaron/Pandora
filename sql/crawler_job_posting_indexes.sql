-- Read-path indexes for crawler.job_posting (Jobs board, /api/jobs*).
--
-- NOT part of this repo's numbered migrations: the `crawler` schema is owned by
-- the job-crawler repo (crawler/src/pgpipe/schema.sql). Copy these into that
-- schema.sql as well so `jobs migrate` keeps them. See README_jobs_indexes.md.
--
-- Apply by hand from the Supabase SQL editor, ONE statement at a time:
-- CREATE INDEX CONCURRENTLY cannot run inside a transaction block, so do not
-- paste the whole file into a single run. Every statement is IF NOT EXISTS
-- and safe to re-run. Check afterwards with:
--   SELECT indexrelid::regclass, indisvalid FROM pg_index
--   WHERE indrelid = 'crawler.job_posting'::regclass;
-- (drop and recreate any index left with indisvalid = false).

-- "By company" sort: WHERE status='open' AND posted_at >= <cutoff>
--   ORDER BY company_slug ASC, posted_at DESC, id DESC
-- Also serves /api/jobs/company/:slug (company_slug = $1 ORDER BY posted_at DESC).
CREATE INDEX CONCURRENTLY IF NOT EXISTS job_posting_open_company_posted_idx
    ON crawler.job_posting (company_slug, posted_at DESC, id DESC)
    WHERE status = 'open';

-- Filter columns on the open set (seniority / work type / employment type
-- dropdowns), each with the feed order so a filtered page can stop early.
CREATE INDEX CONCURRENTLY IF NOT EXISTS job_posting_open_seniority_idx
    ON crawler.job_posting (seniority, posted_at DESC, id DESC)
    WHERE status = 'open';

CREATE INDEX CONCURRENTLY IF NOT EXISTS job_posting_open_location_type_idx
    ON crawler.job_posting (location_type, posted_at DESC, id DESC)
    WHERE status = 'open';

CREATE INDEX CONCURRENTLY IF NOT EXISTS job_posting_open_employment_type_idx
    ON crawler.job_posting (employment_type, posted_at DESC, id DESC)
    WHERE status = 'open';

-- Optional, after the above are valid: the full-table seniority index from
-- schema.sql is superseded by the partial one (every reader filters on
-- status = 'open'), and each extra index slows the crawler's upserts.
-- DROP INDEX CONCURRENTLY IF EXISTS crawler.job_posting_seniority_idx;
