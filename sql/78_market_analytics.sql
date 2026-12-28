-- 78_market_analytics.sql : daily market totals for /market (NOT applied automatically; apply by hand, idempotent).
--
-- Written once a day by the crawler (jobs market-totals), read only by the site server. Totals only: no job rows, no links,
-- no descriptions, no people. Shapes: PLAN-market-analytics.md section 14. role: '*' = whole market, 'field:<id>', else a slug.
-- Kept: market_run 400 days, market_day 45 days, market_week 30 weeks, market_now latest only (the crawler deletes the rest).

CREATE TABLE IF NOT EXISTS public.market_run (
  day              date PRIMARY KEY,
  built_at         timestamptz NOT NULL,
  boards_answered  int NOT NULL,
  boards_both      int NOT NULL,
  jobs             int NOT NULL,
  unmapped         int NOT NULL,
  desc_known       int NOT NULL,
  pay_known        int NOT NULL,
  level_unknown    int NOT NULL
);

CREATE TABLE IF NOT EXISTS public.market_day (
  day        date NOT NULL,
  country    text NOT NULL CHECK (country IN ('US', 'IN', 'EU')),
  role       text NOT NULL,
  open       int NOT NULL,
  new        int NOT NULL,
  closed     int NOT NULL,
  companies  int NOT NULL,
  remote     int NOT NULL,
  lfl_now    int NOT NULL,
  lfl_prev   int NOT NULL,
  PRIMARY KEY (country, role, day)
);

CREATE TABLE IF NOT EXISTS public.market_week (
  week       date NOT NULL,
  country    text NOT NULL CHECK (country IN ('US', 'IN', 'EU')),
  role       text NOT NULL,
  days       smallint NOT NULL,
  open       int NOT NULL,
  new        int NOT NULL,
  closed     int NOT NULL,
  companies  int NOT NULL,
  remote     int NOT NULL,
  lfl        real,
  pay_cur    text,
  pay_p25    int,
  pay_p50    int,
  pay_p75    int,
  pay_n      int,
  PRIMARY KEY (country, role, week)
);

CREATE TABLE IF NOT EXISTS public.market_now (
  country       text NOT NULL CHECK (country IN ('US', 'IN', 'EU')),
  role          text NOT NULL,
  label         text NOT NULL,
  field         text,
  kind          text NOT NULL CHECK (kind IN ('all', 'field', 'role')),
  day           date NOT NULL,
  open          int NOT NULL,
  new7          int NOT NULL,
  closed7       int NOT NULL,
  companies     int NOT NULL,
  change30      real,
  remote_share  real,
  entry_share   real,
  pay_cur       text,
  pay_p50       int,
  pay_n         int,
  stats         jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (country, role)
);

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['market_run', 'market_day', 'market_week', 'market_now'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r);
    END LOOP;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;
