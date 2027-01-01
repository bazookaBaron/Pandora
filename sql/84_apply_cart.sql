-- 84_apply_cart.sql : the Auto Apply cart (NOT applied automatically; apply by hand, after 76; safe to run twice).
-- Apply BEFORE setting APPLY_CART_ENABLED=1 on the site or on the applier. Without it the cart answers "not available yet"
-- and every other part works as before.
--
--   apply_cart        jobs a user picked on the Jobs page and has not started yet. At most 100 per user (one batch).
--   aa_batch_jobs     the exact jobs of a cart batch, moved here from apply_cart in the transaction that creates the batch. The
--                     scheduler makes one task per row ('queued') or writes why it could not ('dropped' + reason).
--   aa_batches.cart_request   set = a cart batch. The scheduler never matches other jobs into it. One batch per request.
--   aa_wallet_start_batch_cart(...)  starts it through aa_wallet_start_batch_core (sql/76), like every other batch. No money
--                     moves here: each application is reserved when a worker takes it, charged when it is submitted and released
--                     otherwise (sql/55, 75). The balance must cover the whole cart at the top rate.
BEGIN;

CREATE TABLE IF NOT EXISTS public.apply_cart (
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key          text NOT NULL CHECK (key ~ '^[0-9a-f]{16}$'),   -- first 16 characters of sha256(url), as in saved_jobs
  url          text NOT NULL,
  title        text NOT NULL,
  company      text,
  company_slug text,
  location     text,
  country      text,
  source       text NOT NULL,
  posted_at    timestamptz,
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS public.aa_batch_jobs (
  batch_id     uuid NOT NULL REFERENCES public.aa_batches(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key          text NOT NULL,
  url          text NOT NULL,
  title        text NOT NULL,
  company      text,
  company_slug text,
  location     text,
  country      text,
  source       text NOT NULL,
  posted_at    timestamptz,
  state        text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'queued', 'dropped')),
  job_key      text,
  reason       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  settled_at   timestamptz,
  PRIMARY KEY (batch_id, key)
);
CREATE INDEX IF NOT EXISTS aa_batch_jobs_user_new_idx ON public.aa_batch_jobs (user_id) WHERE state = 'new';

ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS cart_request text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_aa_batches_cart_request ON public.aa_batches (user_id, cart_request) WHERE cart_request IS NOT NULL;
-- both sides look postings up by address (hash: an address can be longer than a btree entry allows)
CREATE INDEX IF NOT EXISTS idx_aa_jobs_url ON public.aa_jobs USING hash (url);

ALTER TABLE public.apply_cart ENABLE ROW LEVEL SECURITY;      -- no policies: nobody but the service role
ALTER TABLE public.aa_batch_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.apply_cart, public.aa_batch_jobs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.apply_cart, public.aa_batch_jobs TO service_role;

-- p_keys: the cart jobs that passed the site's check a moment ago; others stay in the cart. p_request: one per cart content, so
-- a second click gets the first click's batch back.
CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch_cart(
  p_user uuid, p_request text, p_keys text[], p_rate_product integer, p_rate_service integer, p_window_days integer, p_valid_days integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb; bal bigint; bid uuid; n integer; need bigint;
BEGIN
  IF COALESCE(length(p_request), 0) NOT BETWEEN 16 AND 100 THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_request'); END IF;
  INSERT INTO public.aa_wallets (user_id) VALUES (p_user) ON CONFLICT DO NOTHING;
  SELECT balance_paise INTO bal FROM public.aa_wallets WHERE user_id = p_user FOR UPDATE;   -- one start of a user at a time
  SELECT id INTO bid FROM public.aa_batches WHERE user_id = p_user AND cart_request = p_request;
  IF FOUND THEN RETURN jsonb_build_object('ok', true, 'already', true, 'batch_id', bid, 'balance_paise', bal); END IF;

  PERFORM 1 FROM public.apply_cart WHERE user_id = p_user AND key = ANY(p_keys) FOR UPDATE;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN jsonb_build_object('ok', false, 'reason', 'cart_empty'); END IF;
  IF n <> (SELECT count(DISTINCT k) FROM unnest(p_keys) k) THEN   -- a job was removed since the check
    RETURN jsonb_build_object('ok', false, 'reason', 'cart_changed');
  END IF;
  need := n::bigint * p_rate_product;
  IF bal < need THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_balance', 'balance_paise', bal, 'needed_paise', need, 'shortfall_paise', need - bal);
  END IF;

  r := public.aa_wallet_start_batch_core(p_user, n, p_rate_product, p_rate_service, p_window_days, '{}'::text[], p_valid_days, n);
  IF NOT COALESCE((r->>'ok')::boolean, false) THEN RETURN r; END IF;
  bid := (r->>'batch_id')::uuid;
  UPDATE public.aa_batches SET cart_request = p_request WHERE id = bid;
  INSERT INTO public.aa_batch_jobs (batch_id, user_id, key, url, title, company, company_slug, location, country, source, posted_at)
    SELECT bid, user_id, key, url, title, company, company_slug, location, country, source, posted_at
      FROM public.apply_cart WHERE user_id = p_user AND key = ANY(p_keys);
  DELETE FROM public.apply_cart WHERE user_id = p_user AND key = ANY(p_keys);
  RETURN r || jsonb_build_object('jobs', n);
END $$;
REVOKE ALL ON FUNCTION public.aa_wallet_start_batch_cart(uuid, text, text[], integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aa_wallet_start_batch_cart(uuid, text, text[], integer, integer, integer, integer) TO service_role;

COMMIT;
