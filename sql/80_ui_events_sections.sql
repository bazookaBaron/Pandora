-- 80_ui_events_sections.sql   (NOT applied yet; idempotent). Apply BEFORE deploying the matching server.js.
-- server.js sends section 'home' (and now 'market'), which sql/48's check rejects; one bad row drops its whole batch.
-- 'jobs' stays allowed for old rows.
ALTER TABLE public.ui_events DROP CONSTRAINT IF EXISTS ui_events_section_chk;
ALTER TABLE public.ui_events ADD CONSTRAINT ui_events_section_chk
  CHECK (section IS NULL OR section IN ('home', 'jobs', 'prepare', 'autoapply', 'market', 'referrals', 'me'));
