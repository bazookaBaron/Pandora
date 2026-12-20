-- MIRROR of AutoJobApplier cloud_hunter/saas/sql_pending/32_worker_role_lockdown.sql (keep in sync). Apply LAST: see the
-- deploy order below and in sql/64_aa_task_claim_tokens.sql. 31_worker_needs_you_rpcs.sql (cloud_hunter) must be applied first.
-- ============================================================================
-- 32_worker_role_lockdown.sql  (PENDING: review, then run in the Supabase SQL editor as `postgres`; idempotent)
-- Mirrored in Pandora sql/65_aa_worker_lockdown.sql (same content).
--
-- Audit H2 / H3 (Pandora docs-private/autoapply-isolation-audit.md), part 2 of 2: take away what a compromised
-- Vast box could read with the aa_worker DB login. After this file aa_worker has
--   * no BYPASSRLS (again; 30_worker_role_narrow.sql already set it, a re-created role would not have it);
--   * no SELECT on aa_profiles / aa_answers (profile, answers, needs-you labels come from the broker's /task-user);
--   * on aa_needs_you only INSERT + SELECT (id) (RETURNING id of claim.SWEEP_SUBMITTING_SQL); the dedupe / upsert /
--     dismiss writes go through the 31_worker_needs_you_rpcs.sql functions;
--   * no SELECT / UPDATE on aa_mail_events (OTP mail through the broker's /otp + /otp-consume, scoped to the claimed
--     task's user and the per-claim token);
--   * a guard trigger on aa_tasks: aa_worker may claim (set claimed_by) only a 'queued' unclaimed row and may not
--     reopen a finished task (only the 'applied' overwrite of supervisor.TASK_DONE_SQL force=true is allowed). With the
--     broker's per-claim token (Pandora sql/64), a box can no longer take over another box's in-flight task to read
--     its portal password or resume.
--
-- !! DEPLOY ORDER - apply this LAST. Revoking before the new worker runs everywhere breaks running workers:
--   1. 31_worker_needs_you_rpcs.sql + Pandora sql/64_aa_task_claim_tokens.sql (additive);
--   2. deploy Pandora (routes/workerBroker.js) with AA_BROKER_LEGACY_CLAIMS=1;
--   3. deploy the new worker image; wait until no old worker launch is running (aa_worker_launches);
--   4. unset AA_BROKER_LEGACY_CLAIMS;
--   5. this file (main DB part; the mail part on the MAIL project when AA_MAIL_DB_URL is separate).
-- Roll back: re-run the GRANTs of 28b / 30 for the affected tables (and DROP TRIGGER trg_aa_tasks_worker_guard).
--
-- Remaining (not closed here): aa_worker still chooses which 'queued' row its claim UPDATE takes, so a compromised
-- box can target a specific user's QUEUED task; closing that needs the claim itself behind a SECURITY DEFINER RPC.
-- ============================================================================

ALTER ROLE aa_worker NOBYPASSRLS;

-- ---------------------------------------------------------------- aa_profiles / aa_answers: no access
REVOKE ALL ON public.aa_profiles FROM aa_worker;
REVOKE ALL ON public.aa_answers FROM aa_worker;
DROP POLICY IF EXISTS aa_worker_all ON public.aa_profiles;
DROP POLICY IF EXISTS aa_worker_all ON public.aa_answers;

-- ---------------------------------------------------------------- aa_needs_you: INSERT + SELECT (id) only
REVOKE ALL ON public.aa_needs_you FROM aa_worker;
GRANT INSERT ON public.aa_needs_you TO aa_worker;
GRANT SELECT (id) ON public.aa_needs_you TO aa_worker;            -- INSERT ... RETURNING id (claim sweep)
DROP POLICY IF EXISTS aa_worker_all ON public.aa_needs_you;
DROP POLICY IF EXISTS aa_worker_insert ON public.aa_needs_you;
CREATE POLICY aa_worker_insert ON public.aa_needs_you FOR INSERT TO aa_worker WITH CHECK (true);
DROP POLICY IF EXISTS aa_worker_select_id ON public.aa_needs_you;
-- RETURNING needs the row visible to the SELECT policy; the column grant above limits it to `id`
CREATE POLICY aa_worker_select_id ON public.aa_needs_you FOR SELECT TO aa_worker USING (true);

-- ---------------------------------------------------------------- aa_tasks: claim / reopen guard
CREATE OR REPLACE FUNCTION public.aa_tasks_worker_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user <> 'aa_worker' THEN
    RETURN NEW;
  END IF;
  -- claiming: claimed_by may be set only on a queued, unclaimed row (claim.CLAIM_SQL)
  IF NEW.claimed_by IS NOT NULL AND NEW.claimed_by IS DISTINCT FROM OLD.claimed_by
     AND (OLD.status <> 'queued' OR OLD.claimed_by IS NOT NULL) THEN
    RAISE EXCEPTION 'aa_worker may only claim a queued, unclaimed task' USING ERRCODE = '42501';
  END IF;
  -- a finished task is never reopened; only a late 'applied' result may overwrite it (TASK_DONE_SQL force)
  IF OLD.status IN ('applied', 'skipped', 'failed', 'needs_you', 'cancelled', 'removed')
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NOT (NEW.status = 'applied' AND NEW.claimed_by IS NULL) THEN
    RAISE EXCEPTION 'aa_worker may not reopen a finished task' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_aa_tasks_worker_guard ON public.aa_tasks;
CREATE TRIGGER trg_aa_tasks_worker_guard BEFORE UPDATE ON public.aa_tasks
  FOR EACH ROW EXECUTE FUNCTION public.aa_tasks_worker_guard();

-- ---------------------------------------------------------------- broker claim tokens: never for the worker
DO $$
BEGIN
  IF to_regclass('public.aa_task_claim_tokens') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public.aa_task_claim_tokens FROM aa_worker';
  END IF;
END $$;

-- ---------------------------------------------------------------- customer mail
-- run this part on the MAIL project instead when AA_MAIL_DB_URL points elsewhere (there: ALTER ROLE aa_worker
-- NOBYPASSRLS too). LISTEN aa_mail (the worker's wake-up) needs no table privilege and keeps working.
DO $$
BEGIN
  IF to_regclass('public.aa_mail_events') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public.aa_mail_events FROM aa_worker';
    EXECUTE 'REVOKE UPDATE (consumed_by_task) ON public.aa_mail_events FROM aa_worker';
    EXECUTE 'DROP POLICY IF EXISTS aa_worker_all ON public.aa_mail_events';
  END IF;
END $$;

-- ---------------------------------------------------------------- check (run by hand afterwards)
-- SELECT rolbypassrls FROM pg_roles WHERE rolname = 'aa_worker';                                   -- false
-- SELECT table_name, privilege_type FROM information_schema.role_table_grants
--  WHERE grantee = 'aa_worker' AND table_name IN ('aa_profiles','aa_answers','aa_mail_events');     -- no rows
-- SELECT column_name, privilege_type FROM information_schema.column_privileges
--  WHERE grantee = 'aa_worker' AND table_name = 'aa_needs_you';                                     -- id SELECT, INSERT cols
