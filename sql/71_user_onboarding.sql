-- 71_user_onboarding.sql : onboarding answers, one row per user (NOT applied automatically; apply by hand, idempotent).
--
-- Written and read only by the site server (routes/onboarding.js, service role). Row-level security is on with no
-- policies, so the browser never reads or writes it directly, and the Vast worker roles get nothing.
-- The site works without this table: with ALL_ROLES_ENABLED off (the default) nothing touches it.

CREATE TABLE IF NOT EXISTS public.user_onboarding (
  user_id       uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  goal          text CHECK (goal IN ('apply', 'prepare', 'both')),
  field_id      text,                                  -- config/roleCatalog.json fields[].id
  roles         text[] NOT NULL DEFAULT '{}',
  years         text CHECK (years IN ('0', '1-2', '3-5', '6-9', '10+')),
  country       text CHECK (country IN ('IN', 'US', 'EU')),
  cities        text[] NOT NULL DEFAULT '{}',
  remote        boolean NOT NULL DEFAULT true,
  step          smallint NOT NULL DEFAULT 1,           -- the step to open next (1-5)
  experience    text CHECK (experience IN ('tech', 'all')),
  completed_at  timestamptz,
  skipped_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_onboarding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_onboarding FROM PUBLIC;
REVOKE ALL ON public.user_onboarding FROM anon, authenticated;
DO $$
DECLARE r text;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP
    EXECUTE format('REVOKE ALL ON public.user_onboarding FROM %I', r);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_onboarding TO service_role;
