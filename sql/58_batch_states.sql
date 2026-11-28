-- ============================================================================
-- 58_batch_states.sql   (NOT applied yet; idempotent, safe to re-run; apply AFTER 55. Never drops a column.)
--
-- Batch lifecycle fixes (AutoJobApplier scheduler + Pandora restart / reminders):
--   aa_batches.state_since         when the batch entered its CURRENT status (set by a trigger on every status
--                                  change, whoever writes it). The scheduler closes waiting_supply / waiting_profile
--                                  after 72 h in the state and measures the 48 h quiet spell of a running batch from it.
--   aa_batches.restarted_at        set by POST /api/autoapply/batches/:id/restart (a restart starts the clock afresh).
--   aa_batches.funds_remind_24h_at / funds_remind_72h_at
--                                  one push each while a batch sits in waiting_funds (claimed with a conditional
--                                  update by the website cron); cleared by the trigger when the status changes, so a
--                                  later entry into waiting_funds reminds again.
-- No data is rewritten except the state_since backfill (existing rows: their last update time).
-- 'finished_partial' on a legacy pack batch (rate_paise NULL) is allowed by the status CHECK of sql/55; the
-- scheduler closes a stalled pack batch that way (closed_at / closed_reason), and POST .../restart reopens it.
-- ============================================================================

ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS state_since          timestamptz;
ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS restarted_at         timestamptz;
ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS funds_remind_24h_at  timestamptz;
ALTER TABLE public.aa_batches ADD COLUMN IF NOT EXISTS funds_remind_72h_at  timestamptz;

UPDATE public.aa_batches SET state_since = COALESCE(updated_at, created_at, now()) WHERE state_since IS NULL;
ALTER TABLE public.aa_batches ALTER COLUMN state_since SET DEFAULT now();

CREATE OR REPLACE FUNCTION public.aa_batches_state_since() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.state_since := COALESCE(NEW.state_since, now());
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.state_since := now();
    NEW.funds_remind_24h_at := NULL;
    NEW.funds_remind_72h_at := NULL;
  END IF;
  RETURN NEW;
END $$;

-- 's' sorts after trg_aa_batches_refund_guard (sql/55), so the status it settles on is the one we compare
DROP TRIGGER IF EXISTS trg_aa_batches_state_since ON public.aa_batches;
CREATE TRIGGER trg_aa_batches_state_since BEFORE INSERT OR UPDATE ON public.aa_batches
  FOR EACH ROW EXECUTE FUNCTION public.aa_batches_state_since();

-- the scheduler's role (aa_scheduler / service role) reads these with SELECT *; the worker role never needs them.
-- Cheap lookup for the reminder cron and the stalled-batch pass:
CREATE INDEX IF NOT EXISTS idx_aa_batches_waiting_funds ON public.aa_batches (state_since) WHERE status = 'waiting_funds';
