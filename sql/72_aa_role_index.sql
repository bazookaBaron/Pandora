-- 72_aa_role_index.sql : AI job titles, job index searches, counts per role (NOT applied automatically; apply by hand,
-- idempotent).
--
--   aa_title_sets      the title list one profile gets (routes/titles.js): Gemini, or the role catalogue as fallback
--                      titles = [{"t":"Member of Technical Staff","kind":"same"|"close","on":true}], 1-25 items
--   aa_index_searches  a count request from the site; the control service answers it from the job index file on its disk
--                      by_title = {title: count}, sample = up to 5 {title, company, location, posted_at}
--   aa_role_counts     matching jobs per catalogue role and country, refreshed after each index download
--   aa_batches         titles = the titles the user confirmed for this batch (NULL = the old matching rules);
--                      index_searched_at = when the scheduler last searched the index for it
--
-- Server role only: row-level security is on with no policies, and the Vast worker roles get nothing.

CREATE TABLE IF NOT EXISTS public.aa_title_sets (
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  profile_hash  text NOT NULL CHECK (length(profile_hash) BETWEEN 8 AND 128),
  titles        jsonb NOT NULL CHECK (jsonb_typeof(titles) = 'array' AND jsonb_array_length(titles) BETWEEN 1 AND 25),
  source        text NOT NULL CHECK (source IN ('ai', 'catalog')),
  confirmed_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, profile_hash)
);

CREATE TABLE IF NOT EXISTS public.aa_index_searches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  titles        text[] NOT NULL,
  country       text,
  cities        text[] NOT NULL DEFAULT '{}',
  remote        boolean NOT NULL DEFAULT true,
  years         numeric,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done', 'failed')),
  total         int,
  by_title      jsonb,
  sample        jsonb,
  error         text,
  requested_at  timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX IF NOT EXISTS aa_index_searches_queued_idx ON public.aa_index_searches (requested_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS aa_index_searches_user_idx ON public.aa_index_searches (user_id, requested_at DESC);

CREATE TABLE IF NOT EXISTS public.aa_role_counts (
  role          text NOT NULL,
  country       text NOT NULL,
  n             int NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, country)
);

ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS titles text[];
ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS index_searched_at timestamptz;

-- "Start" with a confirmed title list: sql/55 aa_wallet_start_batch does every wallet check and creates the batch; the
-- titles (and "apply to N only") are stored in the same transaction, so nothing ever sees the batch without them.
CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch_titles(
  p_user uuid, p_size integer, p_rate_product integer, p_rate_service integer,
  p_window_days integer, p_must text[], p_valid_days integer, p_titles text[], p_limit integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF COALESCE(cardinality(p_titles), 0) NOT BETWEEN 1 AND 25 THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_titles'); END IF;
  IF p_limit IS NOT NULL AND (p_limit < 1 OR p_limit > p_size) THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_limit'); END IF;
  r := public.aa_wallet_start_batch(p_user, p_size, p_rate_product, p_rate_service, p_window_days, p_must, p_valid_days);
  IF (r->>'ok')::boolean THEN
    UPDATE public.aa_batches SET titles = p_titles, credits_total = COALESCE(p_limit, credits_total)
     WHERE id = (r->>'batch_id')::uuid;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer) TO service_role;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['aa_title_sets', 'aa_index_searches', 'aa_role_counts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r);
    END LOOP;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END $$;
