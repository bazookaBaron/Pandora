-- 69_referral_company_search.sql
-- Referral "Ask" tab: full company picker + "no one here can refer" flow.
-- Idempotent. The server works before this is applied (it falls back), but
-- apply it for the flag column and the search indexes.

-- 1. Requests saved with 0 referrers ("Save request anyway"): stored for
--    future joiners, no quota consumed, no fan-out at send time.
ALTER TABLE public.referral_requests
  ADD COLUMN IF NOT EXISTS no_referrer_at_send boolean NOT NULL DEFAULT false;
-- Server-only (service role) like target_company_norm; no grant to anon/authenticated.

-- 2. crawler.company name search (GET /api/referral-companies):
--    prefix  -> ilike 'q%'   ; contains -> ilike '%q%'. pg_trgm is installed.
CREATE INDEX IF NOT EXISTS company_name_trgm_idx
  ON crawler.company USING gin (name public.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS company_name_lower_prefix_idx
  ON crawler.company (lower(name) text_pattern_ops);

-- 3. Referrer index build reads opted-in profiles that have a company.
CREATE INDEX IF NOT EXISTS profiles_referral_optin_company_idx
  ON public.profiles (id)
  WHERE receive_referral_notifications = true AND company IS NOT NULL;

-- 4. profiles.company contains-search in the same picker.
CREATE INDEX IF NOT EXISTS profiles_company_trgm_idx
  ON public.profiles USING gin (company public.gin_trgm_ops);
