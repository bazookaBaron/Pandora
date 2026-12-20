-- MIRROR of AutoJobApplier cloud_hunter/saas/sql_pending/33_worker_revoke_task_answers_read.sql (keep in sync).
-- Apply ONLY after this Pandora (POST /task-answers) and the new worker image are deployed: see DEPLOY ORDER below.
-- ============================================================================
-- 33_worker_revoke_task_answers_read.sql  (PENDING: review, then run in the Supabase SQL editor as `postgres`; idempotent)
-- Mirrored in Pandora sql/66_aa_task_answers_worker_revoke.sql (same content).
--
-- Closes a cross-user read left by 32_worker_read_task_answers.sql: it gave aa_worker SELECT on aa_task_answers and an
-- RLS policy USING (true), so any Vast box could read EVERY user's saved application answers over its DB login. The
-- worker now gets the claimed task's answer seeds from the broker (Pandora routes/workerBroker.js POST /task-answers:
-- per-claim token, only that task's user, only the seed columns). After this file aa_worker has on aa_task_answers
-- INSERT only (saas/worker/task_answers.py INSERT_SQL, no RETURNING / ON CONFLICT, so no SELECT is needed), through an
-- INSERT-only policy; no SELECT and no USING (true) policy.
--
-- !! DEPLOY ORDER - run this ONLY AFTER both of these are deployed everywhere:
--   1. Pandora with POST /api/internal/worker/task-answers (routes/workerBroker.js);
--   2. the new worker image (supervisor.prepare_task -> broker.task_answers; child.py seeds from secrets user.seed),
--      and no old worker launch is still running (aa_worker_launches).
-- Run earlier and old workers only lose their answer seed (child.load_seed_answers logs and returns []); applications
-- still go on, nothing breaks.
-- Roll back: re-run 32_worker_read_task_answers.sql.
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.aa_task_answers') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aa_worker') THEN
    -- a table-level REVOKE also removes the column-level SELECT (user_id, question_key, ...) that 32 granted
    EXECUTE 'REVOKE SELECT ON public.aa_task_answers FROM aa_worker';
    EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public.aa_task_answers FROM aa_worker';
    EXECUTE 'DROP POLICY IF EXISTS aa_worker_all ON public.aa_task_answers';
    EXECUTE 'DROP POLICY IF EXISTS aa_worker_select ON public.aa_task_answers';
    -- keep the worker's "Your answers" writes working under RLS (NOBYPASSRLS): INSERT only
    EXECUTE 'GRANT INSERT ON public.aa_task_answers TO aa_worker';
    IF to_regclass('public.aa_task_answers_id_seq') IS NOT NULL THEN
      EXECUTE 'GRANT USAGE ON SEQUENCE public.aa_task_answers_id_seq TO aa_worker';
    END IF;
    EXECUTE 'DROP POLICY IF EXISTS aa_worker_insert ON public.aa_task_answers';
    EXECUTE 'CREATE POLICY aa_worker_insert ON public.aa_task_answers FOR INSERT TO aa_worker WITH CHECK (true)';
  END IF;
END $$;

-- check (expect false, true):
--   SELECT has_table_privilege('aa_worker', 'public.aa_task_answers', 'SELECT'),
--          has_table_privilege('aa_worker', 'public.aa_task_answers', 'INSERT');
