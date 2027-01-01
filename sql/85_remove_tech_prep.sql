-- 85_remove_tech_prep.sql   (NOT applied yet)
-- Removes the interview prep and referral data: 9 tables, 1 view, 4 functions. THIS DELETES THEIR ROWS FOR GOOD.
-- Run it only after (1) a backup that was checked, and (2) the site without these pages is live (older code reads these tables).
-- One transaction. No CASCADE: anything unexpected that depends on them stops it and nothing changes. Safe to run again.
-- Not here: the storage buckets lld-diagrams and referral-resumes, and the profile columns company_verified,
-- company_verified_at, company_verified_domain and receive_referral_notifications (unused now, they do no harm).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Guard ------------------------------------------------------------------------------------------------------------
DO $guard$
DECLARE
  rels  text[] := ARRAY['leetcode_company_problems','lld_problems','lld_code_files','lld_class_diagrams','hld_questions',
                        'interview_questions','user_problem_progress','referral_requests','company_verification_codes','company_readiness'];
  funcs text[] := ARRAY['accept_referral_request(uuid,uuid,text,integer,interval)','get_company_readiness(uuid)',
                        'upsert_leetcode_problem(text,text,text,numeric,numeric,text,text)','remove_company_from_problem(text,text)'];
  names text   := '\m(' || array_to_string(rels || ARRAY['accept_referral_request','get_company_readiness','upsert_leetcode_problem','remove_company_from_problem'], '|') || ')\M';
  rel_ids oid[];
  fn_ids  oid[];
  bad text;
BEGIN
  SELECT coalesce(array_agg(c.oid), '{}') INTO rel_ids FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY (rels);
  SELECT coalesce(array_agg(to_regprocedure('public.' || f)::oid) FILTER (WHERE to_regprocedure('public.' || f) IS NOT NULL), '{}') INTO fn_ids FROM unnest(funcs) f;

  SELECT string_agg(x.what, '; ') INTO bad FROM (
    -- foreign keys from other tables
    SELECT format('foreign key %s on %s', conname, conrelid::regclass) AS what
      FROM pg_constraint WHERE contype = 'f' AND confrelid = ANY (rel_ids) AND conrelid <> ALL (rel_ids)
    UNION ALL
    -- other views and rules
    SELECT DISTINCT format('view or rule on %s', r.ev_class::regclass)
      FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid
      WHERE d.classid = 'pg_rewrite'::regclass AND r.ev_class <> ALL (rel_ids)
        AND ((d.refclassid = 'pg_class'::regclass AND d.refobjid = ANY (rel_ids)) OR (d.refclassid = 'pg_proc'::regclass AND d.refobjid = ANY (fn_ids)))
    UNION ALL
    -- row policies of other tables
    SELECT DISTINCT format('policy %s on %s', p.polname, p.polrelid::regclass)
      FROM pg_depend d JOIN pg_policy p ON p.oid = d.objid
      WHERE d.classid = 'pg_policy'::regclass AND p.polrelid <> ALL (rel_ids)
        AND ((d.refclassid = 'pg_class'::regclass AND d.refobjid = ANY (rel_ids)) OR (d.refclassid = 'pg_proc'::regclass AND d.refobjid = ANY (fn_ids)))
    UNION ALL
    -- partitions and child tables
    SELECT format('child table %s', inhrelid::regclass) FROM pg_inherits WHERE inhparent = ANY (rel_ids) AND inhrelid <> ALL (rel_ids)
    UNION ALL
    -- function bodies are plain text, Postgres does not track them: look for the names
    SELECT format('function %s', p.oid::regprocedure)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND p.oid <> ALL (fn_ids) AND p.prosrc ~* names
    UNION ALL
    -- another version of one of the functions, which the drops below would leave behind
    SELECT format('function %s (unknown version)', p.oid::regprocedure)
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.oid <> ALL (fn_ids)
        AND p.proname IN ('accept_referral_request','get_company_readiness','upsert_leetcode_problem','remove_company_from_problem')
  ) x;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'Stopped, nothing was changed. Still in use by: %', bad; END IF;

  -- scheduled jobs (pg_cron), where installed
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT string_agg(coalesce(jobname, jobid::text), '', '') FROM cron.job WHERE command ~* $1' INTO bad USING names;
    IF bad IS NOT NULL THEN RAISE EXCEPTION 'Stopped, nothing was changed. Still in use by scheduled jobs: %', bad; END IF;
  END IF;
END $guard$;

-- 2. Drops: functions, then the view, then the tables. Their own policies, indexes, triggers and keys go with them. -------
DROP FUNCTION IF EXISTS public.accept_referral_request(uuid, uuid, text, integer, interval);
DROP FUNCTION IF EXISTS public.get_company_readiness(uuid);
DROP FUNCTION IF EXISTS public.upsert_leetcode_problem(text, text, text, numeric, numeric, text, text);
DROP FUNCTION IF EXISTS public.remove_company_from_problem(text, text);

DROP VIEW IF EXISTS public.company_readiness;             -- reads leetcode_company_problems, lld_problems, user_problem_progress

DROP TABLE IF EXISTS public.lld_code_files;               -- key to lld_problems
DROP TABLE IF EXISTS public.lld_class_diagrams;           -- key to lld_problems
DROP TABLE IF EXISTS public.lld_problems;
DROP TABLE IF EXISTS public.leetcode_company_problems;
DROP TABLE IF EXISTS public.hld_questions;
DROP TABLE IF EXISTS public.interview_questions;
DROP TABLE IF EXISTS public.user_problem_progress;
DROP TABLE IF EXISTS public.referral_requests;
DROP TABLE IF EXISTS public.company_verification_codes;

-- 3. Plan usage: only the resume optimizer is counted now. ----------------------------------------------------------------
-- NOT VALID: new and changed rows are checked, old counters of removed features stay as they are and are never read.
-- To clear them too: DELETE FROM public.usage WHERE feature <> 'resume_optimizer'; then
-- ALTER TABLE public.usage VALIDATE CONSTRAINT usage_feature_check;
ALTER TABLE public.usage DROP CONSTRAINT IF EXISTS usage_feature_check;
ALTER TABLE public.usage ADD CONSTRAINT usage_feature_check CHECK (feature IN ('resume_optimizer')) NOT VALID;

CREATE OR REPLACE FUNCTION public.increment_usage(p_user_id uuid, p_feature text, p_period_start timestamptz, p_period_end timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_count integer;
BEGIN
  IF p_feature IS DISTINCT FROM 'resume_optimizer' THEN
    RAISE EXCEPTION 'invalid feature: %', p_feature;
  END IF;

  INSERT INTO public.usage (user_id, feature, usage_count, period_start, period_end)
  VALUES (p_user_id, p_feature, 1, p_period_start, p_period_end)
  ON CONFLICT (user_id, feature, period_start)
  DO UPDATE SET usage_count = public.usage.usage_count + 1,
               updated_at   = now()
  RETURNING usage_count INTO new_count;

  RETURN new_count;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_usage(p_user uuid, p_feature text, p_limit integer, p_period_start timestamptz, p_period_end timestamptz)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_count integer;
BEGIN
  IF p_feature IS DISTINCT FROM 'resume_optimizer' THEN
    RAISE EXCEPTION 'invalid feature: %', p_feature;
  END IF;
  IF p_limit IS NULL OR p_limit <= 0 THEN
    RETURN -1;
  END IF;

  INSERT INTO public.usage (user_id, feature, usage_count, period_start, period_end)
  VALUES (p_user, p_feature, 1, p_period_start, p_period_end)
  ON CONFLICT (user_id, feature, period_start)
  DO UPDATE SET usage_count = public.usage.usage_count + 1,
               updated_at   = now()
    WHERE public.usage.usage_count < p_limit
  RETURNING usage_count INTO new_count;

  IF new_count IS NULL THEN
    RETURN -1;  -- row exists and is at/over the limit
  END IF;
  RETURN new_count;
END $$;

REVOKE ALL ON FUNCTION public.increment_usage(uuid, text, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_usage(uuid, text, integer, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_usage(uuid, text, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_usage(uuid, text, integer, timestamptz, timestamptz) TO service_role;

COMMIT;

-- Left behind, unused and harmless: functions update_lld_problems_updated_at() and update_hld_questions_updated_at(), type
-- answer_status. touch_updated_at() is shared with other tables and stays. profiles_guard_company() and handle_new_user()
-- only use columns of profiles, so they keep working.
