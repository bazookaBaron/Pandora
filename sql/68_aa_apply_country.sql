-- 68_aa_apply_country.sql
-- Auto Apply country lock: a US user is only applied to US jobs, an India user to IN jobs, a Europe user to EU jobs.
--
-- The user's apply country lives in aa_profiles.prefs->>'apply_country' ('US' | 'IN' | 'EU'), written by
-- PUT /api/autoapply/profile (Setup's Role step). When missing, the API and the scheduler derive it the same way:
--   answer fields.country -> public.profiles.country (IP) -> 'IN'
-- (frontend/lib/autoapply/applyCountry.js, AutoJobApplier cloud_hunter/saas/geo.py). No column is needed.
--
-- The scheduler's candidate read and GET /supply now filter aa_jobs by country (country = ANY(...)) on top of
-- company_kind / closed_at / posted_at. Safe to re-run.

-- 1) index for the per-country candidate read (replaces nothing: idx_aa_jobs_open_recent stays for pool_marker etc.)
CREATE INDEX IF NOT EXISTS idx_aa_jobs_open_country_recent
  ON public.aa_jobs (country, company_kind, posted_at DESC) WHERE closed_at IS NULL;

-- 2) OPTIONAL one-off backfill: make every existing user's apply country explicit (same precedence as the code).
--    Not needed for correctness (the code derives it when missing). Review the SELECT first; run the UPDATE by hand.
-- SELECT a.user_id, a.prefs->>'apply_country' AS saved, ans.answer AS fields_country, p.country AS profile_country
--   FROM public.aa_profiles a
--   LEFT JOIN public.aa_answers ans ON ans.user_id = a.user_id AND ans.question_key = 'fields.country'
--   LEFT JOIN public.profiles p ON p.id = a.user_id;
--
-- UPDATE public.aa_profiles a
--    SET prefs = COALESCE(a.prefs, '{}'::jsonb) || jsonb_build_object('apply_country',
--        CASE
--          WHEN lower(ans.answer) IN ('united states', 'united states of america', 'usa', 'us') THEN 'US'
--          WHEN lower(ans.answer) = 'india' THEN 'IN'
--          WHEN lower(ans.answer) IN ('austria','belgium','bulgaria','croatia','cyprus','czech republic','denmark',
--               'estonia','finland','france','germany','greece','hungary','ireland','italy','latvia','lithuania',
--               'luxembourg','malta','netherlands','poland','portugal','romania','slovakia','slovenia','spain',
--               'sweden','united kingdom','switzerland','norway','iceland','liechtenstein') THEN 'EU'
--          WHEN p.country = 'US' THEN 'US'
--          WHEN p.country IN ('AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT',
--               'LU','MT','NL','PL','PT','RO','SK','SI','ES','SE','GB','UK','CH','NO','IS','LI') THEN 'EU'
--          ELSE 'IN'
--        END)
--   FROM public.aa_profiles a2
--   LEFT JOIN public.aa_answers ans ON ans.user_id = a2.user_id AND ans.question_key = 'fields.country'
--   LEFT JOIN public.profiles p ON p.id = a2.user_id
--  WHERE a.user_id = a2.user_id AND a.prefs->>'apply_country' IS NULL;
