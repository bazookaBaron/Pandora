-- 76_any_size_close_titles.sql : any number of applications from 1 to 100, and close titles (apply by hand, after 75).
-- Safe to run twice. The live site keeps working: it calls the same functions with the same named arguments.
--   1. aa_batches.pack_size 1-100 for wallet batches (was 25 / 50 / 100); the retired packs keep their size
--   2. aa_batches.wide_titles: close titles the scheduler may use, in the same country, once the user's own run out
--   3. aa_wallet_start_batch_titles gets p_wide and stores them in the transaction that creates the batch
BEGIN;

ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS wide_titles text[];
ALTER TABLE public.aa_batches DROP CONSTRAINT IF EXISTS aa_batches_pack_size_check;
ALTER TABLE public.aa_batches ADD CONSTRAINT aa_batches_pack_size_check CHECK (
  pack_size IN (25, 50, 100) OR (pack_size = 80 AND rate_paise IS NULL) OR (pack_size BETWEEN 1 AND 100 AND rate_paise IS NOT NULL));

-- the body of sql/75, only the size check differs
CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch_core(
  p_user uuid, p_size integer, p_rate_product integer, p_rate_service integer,
  p_window_days integer, p_must text[], p_valid_days integer, p_wanted integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE bal bigint; bid uuid; used bigint; cap constant integer := 1000;   -- config/tiers.js AUTO_APPLY.monthly_cap
BEGIN
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_size'); END IF;
  IF p_rate_product IS NULL OR p_rate_product <= 0 OR p_rate_service IS NULL OR p_rate_service <= 0
     OR p_rate_service > p_rate_product THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_rate');
  END IF;
  INSERT INTO public.aa_wallets (user_id) VALUES (p_user) ON CONFLICT DO NOTHING;
  SELECT balance_paise INTO bal FROM public.aa_wallets WHERE user_id = p_user FOR UPDATE;
  IF bal < p_rate_product THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'insufficient_balance', 'balance_paise', bal,
                              'needed_paise', p_rate_product, 'shortfall_paise', p_rate_product - bal);
  END IF;
  -- the wallet row is locked: two starts of one user run one after the other, the second sees the first one's batch.
  -- Same count as lib/autoapply/limits.js monthPurchased.
  SELECT COALESCE(SUM(CASE WHEN x.status IN ('refund_due','refunding','refunded','finished_partial')
                             OR (x.rate_paise IS NOT NULL AND x.status = 'cancelled')
                           THEN GREATEST(COALESCE(x.credits_used, 0), 0) ELSE COALESCE(x.credits_total, 0) END), 0)
    INTO used FROM public.aa_batches x
   WHERE x.user_id = p_user
     AND x.purchased_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  IF used + COALESCE(p_wanted, p_size) > cap THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'monthly_cap', 'purchased', used, 'cap', cap, 'balance_paise', bal);
  END IF;
  INSERT INTO public.aa_batches (user_id, pack_kind, pack_size, price_paise, currency, window_days, status,
                                 credits_total, rate_paise, rate_service_paise, purchased_at, expires_at, must_companies)
  VALUES (p_user, NULL, p_size, 0, 'INR', LEAST(GREATEST(COALESCE(p_window_days, 30), 1), 30), 'shortlisting',
          p_size, p_rate_product, p_rate_service, now(), now() + make_interval(days => GREATEST(COALESCE(p_valid_days, 30), 1)),
          COALESCE(p_must, '{}'))
  RETURNING id INTO bid;
  RETURN jsonb_build_object('ok', true, 'batch_id', bid, 'balance_paise', bal);
END $$;
REVOKE ALL ON FUNCTION public.aa_wallet_start_batch_core(uuid, integer, integer, integer, integer, text[], integer, integer) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer);
CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch_titles(
  p_user uuid, p_size integer, p_rate_product integer, p_rate_service integer,
  p_window_days integer, p_must text[], p_valid_days integer, p_titles text[], p_limit integer DEFAULT NULL,
  p_wide text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF COALESCE(cardinality(p_titles), 0) NOT BETWEEN 1 AND 25 THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_titles'); END IF;
  IF COALESCE(cardinality(p_wide), 0) > 25 THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_titles'); END IF;
  IF p_limit IS NOT NULL AND (p_limit < 1 OR p_limit > p_size) THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_limit'); END IF;
  r := public.aa_wallet_start_batch_core(p_user, p_size, p_rate_product, p_rate_service, p_window_days, p_must, p_valid_days,
                                         COALESCE(p_limit, p_size));
  IF (r->>'ok')::boolean THEN
    UPDATE public.aa_batches SET titles = p_titles, wide_titles = NULLIF(p_wide, '{}'), credits_total = COALESCE(p_limit, credits_total)
     WHERE id = (r->>'batch_id')::uuid;
  END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer, text[]) TO service_role;

COMMIT;
