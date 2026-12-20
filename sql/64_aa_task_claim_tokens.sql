-- ============================================================================
-- 64_aa_task_claim_tokens.sql  (PENDING: review, then run in the Supabase SQL editor as `postgres`; idempotent)
--
-- Audit H3 (docs-private/autoapply-isolation-audit.md). The Vast worker's DB login (aa_worker) can UPDATE
-- aa_tasks.claimed_by / lease_until, so the broker (frontend/routes/workerBroker.js) no longer trusts
-- "claimed_by matches" alone: POST /claim-token issues one random token per claim and stores only its sha256 here,
-- bound to (task_id, worker_id, claimed_by, claimed_at). /task-user, /task-assets, /portal-secret, /portal-account,
-- /otp and /otp-consume require it (constant-time compare + live lease). The broker refuses a new token while another
-- worker holds a live (unreleased, used in the last 25 min) one for the same task.
--
-- Only the service role (the broker) touches this table: RLS on, no policies, no grants to anon / authenticated /
-- aa_worker.
--
-- DEPLOY ORDER (H2 + H3):
--   1. this file (additive), and cloud_hunter/saas/sql_pending/31_worker_needs_you_rpcs.sql (additive);
--   2. deploy Pandora with AA_BROKER_LEGACY_CLAIMS=1 (old workers send no claim token);
--   3. deploy the new worker image; wait until no old worker launch is running;
--   4. unset AA_BROKER_LEGACY_CLAIMS (token required everywhere);
--   5. cloud_hunter/saas/sql_pending/32_worker_role_lockdown.sql (revokes; mirrored in sql/65_aa_worker_lockdown.sql).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.aa_task_claim_tokens (
  task_id      uuid PRIMARY KEY REFERENCES public.aa_tasks(id) ON DELETE CASCADE,
  token_hash   text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),   -- sha256 hex of the token; the token is never stored
  worker_id    text NOT NULL,                                        -- aa_worker_launches.worker_id it was issued to
  claimed_by   text NOT NULL,                                        -- aa_tasks.claimed_by at issue
  claimed_at   timestamptz NOT NULL,                                 -- aa_tasks.claimed_at at issue (binds the claim)
  issued_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  released_at  timestamptz
);

ALTER TABLE public.aa_task_claim_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.aa_task_claim_tokens FROM PUBLIC;
REVOKE ALL ON public.aa_task_claim_tokens FROM anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aa_worker') THEN
    EXECUTE 'REVOKE ALL ON public.aa_task_claim_tokens FROM aa_worker';
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.aa_task_claim_tokens TO service_role;

-- old rows are useless once released / idle; a retention job may delete them:
-- DELETE FROM public.aa_task_claim_tokens WHERE COALESCE(released_at, last_used_at, issued_at) < now() - interval '2 days';
