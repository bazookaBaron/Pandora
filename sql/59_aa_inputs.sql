-- 59_aa_inputs.sql — Auto Apply input validation.   NOT applied by anyone but the owner.
-- Idempotent and additive. Apply BEFORE deploying the API build that stores `meta` with learned answers
-- (PUT /needs-you/:id, POST /needs-you/form and /answers/learned write aa_answers.meta).
--
--   1. aa_answers.meta jsonb: the kind / options / limits / label a learned answer (key q.<sha1>) was given for, so
--      reuse is validated against the same rules, and the "Saved answers" page can show the question. NULL for the
--      standard setup answers. meta.once = true marks "do not remember": the row only serves the jobs that asked and
--      is purged by the hourly needs-you job after 3 days.
--   2. Defence in depth CHECK constraints (NOT VALID: they apply to new / changed rows, old rows are left alone):
--        aa_answers.answer       <= 2000 characters, no < >
--        profiles.position/company <= 120 characters, no < >      (onboarding QuickSetup writes these directly)
--        profiles.years_of_experience between 0 and 60

ALTER TABLE public.aa_answers ADD COLUMN IF NOT EXISTS meta jsonb;

DO $$
BEGIN
  IF to_regclass('public.aa_answers') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'aa_answers_answer_sane' AND conrelid = 'public.aa_answers'::regclass) THEN
    ALTER TABLE public.aa_answers
      ADD CONSTRAINT aa_answers_answer_sane CHECK (char_length(answer) <= 2000 AND answer !~ '[<>]') NOT VALID;
  END IF;

  IF to_regclass('public.profiles') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_position_sane' AND conrelid = 'public.profiles'::regclass) THEN
      ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_position_sane CHECK (position IS NULL OR (char_length(position) <= 120 AND position !~ '[<>]')) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_company_sane' AND conrelid = 'public.profiles'::regclass) THEN
      ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_company_sane CHECK (company IS NULL OR (char_length(company) <= 120 AND company !~ '[<>]')) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_yoe_range' AND conrelid = 'public.profiles'::regclass) THEN
      ALTER TABLE public.profiles
        ADD CONSTRAINT profiles_yoe_range CHECK (years_of_experience IS NULL OR (years_of_experience >= 0 AND years_of_experience <= 60)) NOT VALID;
    END IF;
  END IF;
END
$$;
