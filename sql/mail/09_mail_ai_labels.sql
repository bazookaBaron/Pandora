-- ============================================================================
-- 09_mail_ai_labels.sql — MAIL project only. Apply AFTER 08, BEFORE deploying the API that reads mail with AI
-- (frontend/lib/autoapply/mailAi.js). Idempotent; only widens two CHECK lists.
--   kind         + 'action'       the company needs something else from the user (a form, documents, an answer)
--   kind_source  + 'ai'           the whole mail was read; kind (or no kind) is final
--                + 'ai_pending'   waiting to be read (retried every 5 minutes)
-- ============================================================================
ALTER TABLE public.aa_mail_events DROP CONSTRAINT IF EXISTS aa_mail_events_kind_check;
ALTER TABLE public.aa_mail_events ADD CONSTRAINT aa_mail_events_kind_check
  CHECK (kind IS NULL OR kind IN ('interview','assessment','offer','action','recruiter','rejection'));

ALTER TABLE public.aa_mail_events DROP CONSTRAINT IF EXISTS aa_mail_events_kind_source_chk;
ALTER TABLE public.aa_mail_events ADD CONSTRAINT aa_mail_events_kind_source_chk
  CHECK (kind_source IS NULL OR kind_source IN ('rule_confirmed','rule_weak','ai','ai_pending'));

CREATE INDEX IF NOT EXISTS idx_aa_mail_ai_pending ON public.aa_mail_events (id) WHERE kind_source = 'ai_pending';
