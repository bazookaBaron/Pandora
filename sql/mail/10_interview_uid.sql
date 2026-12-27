-- 10_interview_uid.sql  (MAIL project. NOT applied automatically; idempotent. Optional: the site works without it)
--
-- The calendar UID of the invite an interview came from. A rescheduled invite carries the UID of the first one, and a
-- cancellation too, so lib/autoapply/inbound.js can replace / remove exactly that interview. Without this column it
-- falls back to the start time (cancelled) or to the company's only upcoming calendar interview (rescheduled).
ALTER TABLE public.aa_interviews ADD COLUMN IF NOT EXISTS ics_uid text;
CREATE INDEX IF NOT EXISTS idx_aa_interviews_user_uid ON public.aa_interviews (user_id, ics_uid) WHERE ics_uid IS NOT NULL;
-- PostgREST: see the new column at once
NOTIFY pgrst, 'reload schema';
