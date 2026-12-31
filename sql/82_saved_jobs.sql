-- 82_saved_jobs.sql : jobs a user saved from the Jobs search (NOT applied automatically; apply by hand, safe to run twice).
-- Apply BEFORE setting JOBS_SEARCH_ENABLED=1; without it search works and saving answers "not available yet".
--
-- The jobs themselves live in a daily search file, never in this database. The copy here is what the user still sees after the
-- job left the file. key = first 16 characters of sha256(url). Read and written by the site server only (service role).
-- closed_at is set when a new file no longer has the job; the server deletes rows 90 days after that. At most 200 per user.
BEGIN;

CREATE TABLE IF NOT EXISTS public.saved_jobs (
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key        text NOT NULL CHECK (key ~ '^[0-9a-f]{16}$'),
  url        text NOT NULL,
  title      text NOT NULL,
  company    text,
  location   text,
  country    text,
  saved_at   timestamptz NOT NULL DEFAULT now(),
  closed_at  timestamptz,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS saved_jobs_key_idx ON public.saved_jobs (key);
CREATE INDEX IF NOT EXISTS saved_jobs_closed_idx ON public.saved_jobs (closed_at) WHERE closed_at IS NOT NULL;

ALTER TABLE public.saved_jobs ENABLE ROW LEVEL SECURITY;   -- no policies: nobody but the service role
REVOKE ALL ON public.saved_jobs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_jobs TO service_role;

COMMIT;
