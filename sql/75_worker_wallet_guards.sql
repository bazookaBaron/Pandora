-- 75_worker_wallet_guards.sql  (NOT applied automatically: review, then run in the Supabase SQL editor as `postgres`.
-- Idempotent, one transaction. Any order with the site and applier deploys: signatures, defaults, results and grants are
-- the same as today, plus one new reason, 'monthly_cap', which an older site answers with its general start error.)
--
--  1. aa_wallet_reserve / aa_wallet_capture (sql/55): called over the worker login without p_worker they skipped "is this
--     task held by you?", so a taken-over worker box could charge any task. That call now gets 'not_held_by_worker'. The
--     applier always passes its worker id (saas/worker/claim.py); postgres and service_role may still leave it out.
--     session_user is the login role; inside a SECURITY DEFINER function current_user is always the owner.
--  2. aa_task_answers (sql/66): the worker login could insert rows for any user. Now only for a task that is in flight,
--     with that task's own user and batch. A refused row loses that record only, never the application.
--  3. monthly cap (1000 applications, IST calendar month): counted again under the wallet lock, so two starts sent at the
--     same moment cannot both pass. Batch sizes (25 / 50 / 100) and rates are unchanged.
BEGIN;

-- ── 1. the worker must name itself ──────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.aa_wallet_reserve(p_task uuid, p_worker text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t public.aa_tasks; b public.aa_batches; jkind text; amt integer; bal bigint; outst bigint;
BEGIN
  SELECT * INTO t FROM public.aa_tasks WHERE id = p_task FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('wallet', true, 'ok', false, 'reason', 'task_missing'); END IF;
  IF (p_worker IS NULL AND session_user::text LIKE 'aa\_worker%')
     OR (p_worker IS NOT NULL AND t.claimed_by IS DISTINCT FROM p_worker) THEN
    RETURN jsonb_build_object('wallet', true, 'ok', false, 'reason', 'not_held_by_worker');
  END IF;
  SELECT * INTO b FROM public.aa_batches WHERE id = t.batch_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('wallet', true, 'ok', false, 'reason', 'batch_missing'); END IF;
  IF b.rate_paise IS NULL THEN RETURN jsonb_build_object('wallet', false, 'ok', true, 'reason', 'not_wallet_batch'); END IF;
  SELECT company_kind INTO jkind FROM public.aa_jobs WHERE job_key = t.job_key;
  amt := CASE WHEN jkind = 'product' THEN b.rate_paise ELSE COALESCE(b.rate_service_paise, b.rate_paise) END;
  INSERT INTO public.aa_wallets (user_id) VALUES (b.user_id) ON CONFLICT DO NOTHING;
  SELECT balance_paise INTO bal FROM public.aa_wallets WHERE user_id = b.user_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.aa_wallet_ledger WHERE task_id = p_task AND kind = 'capture') THEN
    RETURN jsonb_build_object('wallet', true, 'ok', true, 'reserved', false, 'already', true, 'amount_paise', amt);
  END IF;
  SELECT COALESCE(SUM(held_delta_paise), 0) INTO outst FROM public.aa_wallet_ledger WHERE task_id = p_task;
  IF outst > 0 THEN
    RETURN jsonb_build_object('wallet', true, 'ok', true, 'reserved', false, 'already', true, 'amount_paise', outst);
  END IF;
  IF bal < amt THEN
    RETURN jsonb_build_object('wallet', true, 'ok', false, 'reason', 'insufficient_funds', 'balance_paise', bal, 'needed_paise', amt);
  END IF;
  INSERT INTO public.aa_wallet_ledger (user_id, delta_paise, held_delta_paise, kind, batch_id, task_id, note)
  VALUES (b.user_id, -amt, amt, 'hold', b.id, p_task, COALESCE(jkind, 'unknown'));
  UPDATE public.aa_wallets SET balance_paise = balance_paise - amt, held_paise = held_paise + amt, updated_at = now()
   WHERE user_id = b.user_id;
  RETURN jsonb_build_object('wallet', true, 'ok', true, 'reserved', true, 'amount_paise', amt);
END $$;

CREATE OR REPLACE FUNCTION public.aa_wallet_capture(p_task uuid, p_worker text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t public.aa_tasks; b public.aa_batches;
BEGIN
  SELECT * INTO t FROM public.aa_tasks WHERE id = p_task FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('wallet', true, 'captured', false, 'reason', 'task_missing'); END IF;
  IF (p_worker IS NULL AND session_user::text LIKE 'aa\_worker%')
     OR (p_worker IS NOT NULL AND (t.claimed_by IS DISTINCT FROM p_worker
         OR t.status NOT IN ('claimed','running','waiting_code','submitting'))) THEN
    RETURN jsonb_build_object('wallet', true, 'captured', false, 'reason', 'not_held_by_worker');
  END IF;
  SELECT * INTO b FROM public.aa_batches WHERE id = t.batch_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('wallet', true, 'captured', false, 'reason', 'batch_missing'); END IF;
  RETURN public.aa_wallet_capture_core(t, b);
END $$;

REVOKE ALL ON FUNCTION public.aa_wallet_reserve(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.aa_wallet_capture(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aa_wallet_reserve(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.aa_wallet_capture(uuid, text) TO service_role;

-- ── 2. a worker writes answers only for a task in flight ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.aa_task_answers_worker_ok(p_task uuid, p_user uuid, p_batch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.aa_tasks t
                  WHERE t.id = p_task AND t.user_id = p_user AND (p_batch IS NULL OR t.batch_id = p_batch)
                    AND t.status IN ('claimed','running','waiting_code','submitting'));
$$;
REVOKE ALL ON FUNCTION public.aa_task_answers_worker_ok(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aa_worker') THEN
    GRANT EXECUTE ON FUNCTION public.aa_wallet_reserve(uuid, text) TO aa_worker;
    GRANT EXECUTE ON FUNCTION public.aa_wallet_capture(uuid, text) TO aa_worker;
    GRANT EXECUTE ON FUNCTION public.aa_task_answers_worker_ok(uuid, uuid, uuid) TO aa_worker;
    IF to_regclass('public.aa_task_answers') IS NOT NULL THEN
      EXECUTE 'DROP POLICY IF EXISTS aa_worker_insert ON public.aa_task_answers';
      EXECUTE 'CREATE POLICY aa_worker_insert ON public.aa_task_answers FOR INSERT TO aa_worker '
           || 'WITH CHECK (public.aa_task_answers_worker_ok(task_id, user_id, batch_id))';
    END IF;
  END IF;
END $$;

-- ── 3. monthly cap under the wallet lock ────────────────────────────────────────────────────────────────────
-- the body of sql/55 aa_wallet_start_batch plus the count; p_wanted = applications this batch will really use
CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch_core(
  p_user uuid, p_size integer, p_rate_product integer, p_rate_service integer,
  p_window_days integer, p_must text[], p_valid_days integer, p_wanted integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE bal bigint; bid uuid; used bigint; cap constant integer := 1000;   -- config/tiers.js AUTO_APPLY.monthly_cap
BEGIN
  IF p_size NOT IN (25, 50, 100) THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_size'); END IF;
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

CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch(
  p_user uuid, p_size integer, p_rate_product integer, p_rate_service integer,
  p_window_days integer DEFAULT 30, p_must text[] DEFAULT '{}', p_valid_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN public.aa_wallet_start_batch_core(p_user, p_size, p_rate_product, p_rate_service, p_window_days, p_must, p_valid_days, p_size);
END $$;
REVOKE ALL ON FUNCTION public.aa_wallet_start_batch(uuid, integer, integer, integer, integer, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aa_wallet_start_batch(uuid, integer, integer, integer, integer, text[], integer) TO service_role;

-- only where sql/72 is applied: "apply to N only" counts N, not the batch size
DO $do$
BEGIN
  IF to_regprocedure('public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer)') IS NULL THEN RETURN; END IF;
  EXECUTE $def$
CREATE OR REPLACE FUNCTION public.aa_wallet_start_batch_titles(
  p_user uuid, p_size integer, p_rate_product integer, p_rate_service integer,
  p_window_days integer, p_must text[], p_valid_days integer, p_titles text[], p_limit integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
DECLARE r jsonb;
BEGIN
  IF COALESCE(cardinality(p_titles), 0) NOT BETWEEN 1 AND 25 THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_titles'); END IF;
  IF p_limit IS NOT NULL AND (p_limit < 1 OR p_limit > p_size) THEN RETURN jsonb_build_object('ok', false, 'reason', 'bad_limit'); END IF;
  r := public.aa_wallet_start_batch_core(p_user, p_size, p_rate_product, p_rate_service, p_window_days, p_must, p_valid_days,
                                         COALESCE(p_limit, p_size));
  IF (r->>'ok')::boolean THEN
    UPDATE public.aa_batches SET titles = p_titles, credits_total = COALESCE(p_limit, credits_total)
     WHERE id = (r->>'batch_id')::uuid;
  END IF;
  RETURN r;
END $fn$;
  $def$;
  REVOKE ALL ON FUNCTION public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.aa_wallet_start_batch_titles(uuid, integer, integer, integer, integer, text[], integer, text[], integer) TO service_role;
END $do$;

COMMIT;
