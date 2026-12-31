-- 11_notify_mail_grant.sql   MAIL project (NOT applied yet; idempotent).
-- sql/mail/01 revokes PUBLIC and never grants the API's role, so rpc('aa_notify_mail') fails with "permission denied"
-- and a worker waiting for a code only finds it on its next poll.
GRANT EXECUTE ON FUNCTION public.aa_notify_mail(uuid, bigint) TO service_role;
