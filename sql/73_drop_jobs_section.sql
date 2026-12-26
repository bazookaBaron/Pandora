-- 73_drop_jobs_section.sql : removes what only the Jobs section, its analytics and job alerts used (apply by hand, AFTER the
-- site without the Jobs section is live). Cannot be undone; backup taken 2026-12-26.
-- No CASCADE on purpose: if anything still depends on one of these, the whole script stops and nothing is dropped.
-- Kept: everything in the crawler schema except the three functions below (Auto Apply reads its jobs from there).
BEGIN;
DROP FUNCTION IF EXISTS public.company_subscription_new_postings(timestamptz);
DROP FUNCTION IF EXISTS crawler.compute_market_snapshot();
DROP FUNCTION IF EXISTS crawler.jobs_analytics();
DROP FUNCTION IF EXISTS crawler.market_analytics(text);
DROP TABLE IF EXISTS public.company_subscription_alerts_sent;
DROP TABLE IF EXISTS public.company_subscriptions;
DROP TABLE IF EXISTS public.jobs_market_snapshot_breakdown_daily;
DROP TABLE IF EXISTS public.jobs_market_snapshot_daily;
DROP TABLE IF EXISTS public.market_snapshots;
COMMIT;
