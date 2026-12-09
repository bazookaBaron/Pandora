-- 63_aa_task_answers.sql — every answer the bot used on a job (NOT applied automatically; apply by hand, idempotent).
--
-- Written by the worker after each application (AutoJobApplier saas/worker/task_answers.py, direct Postgres,
-- service role): one row per filled form field. Read by the "Your answers" page (routes/autoapplyAnswers.js,
-- service role) and by the browser through RLS (own rows only, never writes).
-- Contract (the worker inserts exactly these columns):
--   question_key  'q.' + first 16 hex of sha1(normalised label) - the same key aa_answers uses - or a standard key
--   type          text | number | select | radio | checkbox | date | textarea | email | tel | url
--   options       the site's own choices for that field (jsonb array of strings, [] when free input)
--   source        profile | learned | rules | knowledge | llm | guess
--   confidence    0..1, NULL when unknown

CREATE TABLE IF NOT EXISTS public.aa_task_answers (
  id            bigserial PRIMARY KEY,
  task_id       uuid NOT NULL REFERENCES public.aa_tasks(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  batch_id      uuid REFERENCES public.aa_batches(id) ON DELETE CASCADE,
  question_key  text NOT NULL CHECK (length(question_key) BETWEEN 1 AND 200),
  label         text NOT NULL CHECK (length(label) <= 500),
  type          text NOT NULL DEFAULT 'text',
  options       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  answer        text NOT NULL CHECK (length(answer) <= 2000),
  source        text NOT NULL DEFAULT 'rules',
  confidence    real CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS aa_task_answers_batch_idx ON public.aa_task_answers (batch_id, question_key, created_at DESC);
CREATE INDEX IF NOT EXISTS aa_task_answers_user_idx  ON public.aa_task_answers (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS aa_task_answers_task_idx  ON public.aa_task_answers (task_id);

ALTER TABLE public.aa_task_answers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS aa_task_answers_select_own ON public.aa_task_answers;
CREATE POLICY aa_task_answers_select_own ON public.aa_task_answers
  FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.aa_task_answers FROM anon, authenticated;
GRANT SELECT ON public.aa_task_answers TO authenticated;

-- the narrowed worker role (AutoJobApplier saas/sql_pending/28b, 30), when it exists, inserts the rows
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aa_worker') THEN
    EXECUTE 'GRANT INSERT ON public.aa_task_answers TO aa_worker';
    EXECUTE 'GRANT USAGE ON SEQUENCE public.aa_task_answers_id_seq TO aa_worker';
  END IF;
END $$;
