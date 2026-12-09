-- ============================================================================
-- 08_mail_details.sql — MAIL project only. Apply AFTER 07. Idempotent. Migration file only: run by hand.
-- details: structured fields for Test and Offer mail, extracted when the mail is tagged
-- (frontend/lib/autoapply/mailDetails.js). Interview fields stay in aa_interviews.
--   assessment: { type, company, role, platform, test_url, deadline_at, deadline_text, deadline_has_time, duration_min }
--   offer:      { type, company, role, ctc_text, joining_date, joining_text, respond_by, respond_text }
-- The API stores and reads without the column until this runs.
-- ============================================================================
ALTER TABLE public.aa_mail_events ADD COLUMN IF NOT EXISTS details jsonb;
