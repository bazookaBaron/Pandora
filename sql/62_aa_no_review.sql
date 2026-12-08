-- 62_aa_no_review.sql — no approval step before applying (NOT applied automatically; apply by hand, idempotent).
--
-- Batches go paid -> shortlisting -> running: the scheduler queues the matched jobs at once and ignores
-- aa_profiles.review_before_apply (AutoJobApplier saas/scheduler.py). This file:
--   1. defaults review_before_apply to false and turns it off for every existing profile;
--   2. ends the review window of any batch still in 'review', so the scheduler's next pass queues its
--      shortlisted tasks and moves it to 'running' (release_reviews). Paused batches with a future review_until
--      resume straight to 'running' too.
-- The column and the 'review' status stay, so older batches and older API builds keep working.

ALTER TABLE public.aa_profiles ALTER COLUMN review_before_apply SET DEFAULT false;
UPDATE public.aa_profiles SET review_before_apply = false WHERE review_before_apply IS DISTINCT FROM false;

UPDATE public.aa_batches SET review_until = now()
 WHERE status IN ('review', 'paused') AND review_until IS NOT NULL AND review_until > now();
