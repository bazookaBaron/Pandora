-- 74_referral_accept_expiry.sql
-- accept_referral_request (sql/51) also claimed a request whose expires_at had passed but which the daily sweep had
-- not flipped to 'expired' yet. Same signature, grants and behaviour, plus one condition: expires_at > now(). An
-- expired request returns 0 rows, which every deployed server version already answers as already_accepted.
-- The server checks the date itself too, so it works before this is applied. Idempotent. Run AFTER 51.
CREATE OR REPLACE FUNCTION public.accept_referral_request(
  p_id uuid, p_user uuid, p_company_norm text, p_limit integer, p_window interval DEFAULT interval '24 hours'
) RETURNS SETOF public.referral_requests
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('referral_accept:' || p_user::text, 0));
  SELECT count(*) INTO n FROM public.referral_requests
   WHERE accepted_by_user_id = p_user AND accepted_at > now() - p_window;
  IF n >= p_limit THEN RAISE EXCEPTION 'accept_limit'; END IF;
  RETURN QUERY
  UPDATE public.referral_requests r
     SET status = 'accepted', accepted_by_user_id = p_user, accepted_at = now()
   WHERE r.id = p_id AND r.status = 'open'
     AND r.expires_at > now()
     AND r.target_company_norm = p_company_norm
     AND r.poster_user_id <> p_user
  RETURNING r.*;
END $$;

REVOKE EXECUTE ON FUNCTION public.accept_referral_request(uuid, uuid, text, integer, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_referral_request(uuid, uuid, text, integer, interval) TO service_role;
