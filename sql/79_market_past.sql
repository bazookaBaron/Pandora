-- 79_market_past.sql : weekly history from the older market report (NOT applied automatically; apply by hand, idempotent).
--
-- A different sample from market_day / market_week (fewer boards, jobs of any age), so the site draws it as its own chart and
-- never joins the two. Written by the crawler (jobs market-backfill). part: compare numbers only inside one part, because the
-- way jobs were counted changed between them. remote_share and pay are null when unknown. Drop this table when
-- market_week holds 12 weeks.

CREATE TABLE IF NOT EXISTS public.market_past (
  week         date NOT NULL,
  country      text NOT NULL CHECK (country IN ('US', 'IN', 'EU')),
  role         text NOT NULL,
  days         smallint NOT NULL,
  open         int NOT NULL,
  new          int NOT NULL,
  remote_share real,
  pay_usd_p50  int,
  pay_n        int,
  part         smallint NOT NULL,
  PRIMARY KEY (country, role, week)
);

DO $$
DECLARE r text;
BEGIN
  ALTER TABLE public.market_past ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.market_past FROM PUBLIC;
  REVOKE ALL ON public.market_past FROM anon, authenticated;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP
    EXECUTE format('REVOKE ALL ON public.market_past FROM %I', r);
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.market_past TO service_role;
END $$;
