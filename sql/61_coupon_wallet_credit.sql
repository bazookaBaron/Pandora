-- 61_coupon_wallet_credit.sql — coupon kind 'wallet_credit' (NOT applied automatically; apply by hand).
--
-- AutoApply is paid from the wallet now (sql/55), so the old per-pack coupons no longer apply. A wallet_credit
-- coupon, redeemed at /pricing ("Have a code?") or on Start a batch, does two things:
--   1. credits coupons.credit_paise to the user's wallet (aa_wallet_adjust, idempotent per redemption);
--   2. grants coupons.plan for one term when the user has no active plan (Auto Apply needs Pro/Max).
-- per_user_limit NULL = the same account can redeem it again (a tester can keep topping up).

ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS credit_paise bigint CHECK (credit_paise IS NULL OR credit_paise > 0);
ALTER TABLE public.coupons DROP CONSTRAINT IF EXISTS coupons_kind_check;
ALTER TABLE public.coupons ADD CONSTRAINT coupons_kind_check CHECK (kind IN ('free_all', 'per_job_rupee', 'wallet_credit'));

DROP FUNCTION IF EXISTS public.redeem_coupon(text, uuid, text, boolean);
CREATE FUNCTION public.redeem_coupon(p_code text, p_user uuid, p_target text, p_dry boolean DEFAULT false)
RETURNS TABLE (redemption_id uuid, kind text, plan text, max_pack_size integer, credit_paise bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c   public.coupons;
  n   integer;
  rid uuid;
BEGIN
  IF p_target NOT IN ('plan', 'autoapply') THEN RAISE EXCEPTION 'coupon_not_applicable'; END IF;
  IF p_dry THEN
    SELECT * INTO c FROM public.coupons WHERE code = upper(btrim(p_code));
  ELSE
    SELECT * INTO c FROM public.coupons WHERE code = upper(btrim(p_code)) FOR UPDATE;
  END IF;
  IF NOT FOUND OR NOT c.active OR (c.expires_at IS NOT NULL AND c.expires_at <= now()) THEN
    RAISE EXCEPTION 'coupon_invalid';
  END IF;
  IF c.kind = 'per_job_rupee' AND p_target <> 'autoapply' THEN RAISE EXCEPTION 'coupon_not_applicable'; END IF;
  IF c.max_uses IS NOT NULL AND c.uses >= c.max_uses THEN RAISE EXCEPTION 'coupon_used_up'; END IF;
  IF c.per_user_limit IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.coupon_redemptions r WHERE r.code = c.code AND r.user_id = p_user;
    IF n >= c.per_user_limit THEN RAISE EXCEPTION 'coupon_already_used'; END IF;
  END IF;
  IF NOT p_dry THEN
    UPDATE public.coupons SET uses = uses + 1 WHERE code = c.code;
    INSERT INTO public.coupon_redemptions (code, user_id, target) VALUES (c.code, p_user, p_target) RETURNING id INTO rid;
  END IF;
  RETURN QUERY SELECT rid, c.kind, c.plan,
    COALESCE(c.max_pack_size, CASE WHEN c.kind = 'free_all' THEN 50 ELSE NULL END), c.credit_paise;
END $$;
REVOKE EXECUTE ON FUNCTION public.redeem_coupon(text, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_coupon(text, uuid, text, boolean) TO service_role;

-- Tester coupon: Rs 50,000 of wallet credit (the maximum top-up; ~2,700 applications) + Max plan for a term.
-- Redeemable repeatedly by any account that has the code; delete the row (or set active = false) to retire it.
INSERT INTO public.coupons (code, kind, plan, credit_paise, max_uses, per_user_limit, expires_at, note)
VALUES ('PANDORA-UNLIMITED', 'wallet_credit', 'max', 5000000, NULL, NULL, now() + interval '90 days', 'owner testing: wallet credit + Max')
ON CONFLICT (code) DO NOTHING;
