-- 77_email_forward.sql : forward company mail to the user's own email (apply by hand, after 76). Safe to run twice.
-- Run it BEFORE deploying the site code; until then forwarding stays off and everything else works as before.
--   forward_email         the address registered with Cloudflare Email Routing (lower case)
--   forward_cf_id         its Cloudflare destination address id
--   forward_requested_at  when Cloudflare last sent its "verify your email" mail
--   forward_verified_at   when the user tapped the link in it; NULL = not verified, nothing is forwarded
-- Written by the API only (service role): RLS on aa_profiles lets a user read their own row and write nothing.
BEGIN;

ALTER TABLE public.aa_profiles
  ADD COLUMN IF NOT EXISTS forward_email text,
  ADD COLUMN IF NOT EXISTS forward_cf_id text,
  ADD COLUMN IF NOT EXISTS forward_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS forward_verified_at timestamptz;

-- Application forms now always carry the user's own email: whoever has none on file gets their sign-in email.
UPDATE public.aa_profiles p SET contact_email = u.email
  FROM auth.users u
 WHERE u.id = p.user_id AND NULLIF(btrim(p.contact_email), '') IS NULL AND NULLIF(btrim(u.email), '') IS NOT NULL;

COMMIT;
