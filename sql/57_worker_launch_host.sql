-- 57_worker_launch_host.sql - which Vast host a launch landed on, and why a launch failed to boot.
-- aa-control (AutoJobApplier saas/control/autoscale.py) records the rented offer's machine_id / host_id at launch and
-- sets boot_failed_reason when the box never reached the database (heartbeat reason 'db_unreachable' written by the
-- broker, or 'no_health_row' set by aa-control). Launches with boot_failed_reason are the exclusion list for the next
-- offer search (7 days) and the 3-in-24h pause; no extra table.
-- Apply BEFORE deploying the aa-control / broker code that uses it. Additive and idempotent (columns nullable).
ALTER TABLE public.aa_worker_launches
  ADD COLUMN IF NOT EXISTS machine_id         bigint,
  ADD COLUMN IF NOT EXISTS host_id            bigint,
  ADD COLUMN IF NOT EXISTS boot_failed_reason text;

CREATE INDEX IF NOT EXISTS ix_aa_worker_launches_boot_failed
  ON public.aa_worker_launches (created_at DESC) WHERE boot_failed_reason IS NOT NULL;
