ALTER TABLE public.assistant_tool_calls DROP CONSTRAINT assistant_tool_calls_permission_check;
ALTER TABLE public.assistant_tool_calls ADD CONSTRAINT assistant_tool_calls_permission_check
  CHECK (permission IN ('act', 'confirm', 'never', 'unknown', 'read'));
ALTER TABLE public.assistant_tool_calls DROP CONSTRAINT assistant_tool_calls_outcome_check;
ALTER TABLE public.assistant_tool_calls ADD CONSTRAINT assistant_tool_calls_outcome_check
  CHECK (outcome IN ('ok', 'error', 'refused', 'started', 'held'));
COMMENT ON COLUMN public.assistant_tool_calls.permission IS 'act = reversible, no customer contact, no money; confirm = may reach a customer or involves an amount; never = always refused. read is the old name for act on rows before 19 Dec 2026.';
COMMENT ON COLUMN public.assistant_tool_calls.outcome IS 'ok = it ran; error = it ran and failed; refused = not allowed to run; started = written before a change is attempted, followed by an ok or error row; held = a confirm tool waiting for the owner''s yes.';

CREATE TABLE public.assistant_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  message_id uuid REFERENCES public.assistant_messages(id),
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('done', 'undone')),
  tool text NOT NULL,
  permission text NOT NULL CHECK (permission IN ('act', 'confirm')),
  summary text NOT NULL,
  arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
  undo jsonb,
  reverses uuid UNIQUE REFERENCES public.assistant_actions(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'undone') = (reverses IS NOT NULL))
);
CREATE INDEX assistant_actions_conversation_idx ON public.assistant_actions (conversation_id, created_at DESC);
CREATE INDEX assistant_actions_message_idx ON public.assistant_actions (message_id);
CREATE INDEX assistant_actions_owner_idx ON public.assistant_actions (owner_id, created_at DESC);
GRANT SELECT, INSERT ON public.assistant_actions TO authenticated;
GRANT ALL ON public.assistant_actions TO service_role;
ALTER TABLE public.assistant_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant actions" ON public.assistant_actions
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners record their own assistant actions" ON public.assistant_actions
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_actions IS 'Every change the assistant made. kind done = it changed something (undo holds how to take it back; null means it cannot be undone from the assistant). kind undone = it took one back; reverses points at the done row, and is unique so a change is undone at most once. Insert-only from the app.';

CREATE TABLE public.assistant_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  message_id uuid REFERENCES public.assistant_messages(id),
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('asked', 'yes', 'no', 'dropped')),
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  answers uuid UNIQUE REFERENCES public.assistant_confirmations(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'asked') = (answers IS NULL))
);
CREATE INDEX assistant_confirmations_conversation_idx ON public.assistant_confirmations (conversation_id, created_at DESC);
CREATE INDEX assistant_confirmations_message_idx ON public.assistant_confirmations (message_id);
CREATE INDEX assistant_confirmations_owner_idx ON public.assistant_confirmations (owner_id, created_at DESC);
GRANT SELECT, INSERT ON public.assistant_confirmations TO authenticated;
GRANT ALL ON public.assistant_confirmations TO service_role;
ALTER TABLE public.assistant_confirmations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant confirmations" ON public.assistant_confirmations
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners record their own assistant confirmations" ON public.assistant_confirmations
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_confirmations IS 'One question per intent. kind asked = the assistant asked the owner to confirm the changes listed in actions (tool, arguments and the line he was shown). A second row with answers pointing at it records what he said: yes, no, or dropped (he said something else). answers is unique, so a question is answered once. Insert-only from the app.';

CREATE TABLE public.assistant_kept (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  conversation_id uuid REFERENCES public.assistant_conversations(id),
  kind text NOT NULL CHECK (kind IN ('note', 'reminder', 'draft')),
  customer_key text,
  customer_name text,
  body text NOT NULL,
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK ((kind = 'reminder') = (due_at IS NOT NULL)),
  CHECK (kind = 'reminder' OR customer_name IS NOT NULL)
);
CREATE INDEX assistant_kept_owner_idx ON public.assistant_kept (owner_id, kind, created_at DESC);
CREATE INDEX assistant_kept_conversation_idx ON public.assistant_kept (conversation_id);
CREATE INDEX assistant_kept_due_idx ON public.assistant_kept (due_at) WHERE kind = 'reminder' AND removed_at IS NULL;
GRANT SELECT, INSERT ON public.assistant_kept TO authenticated;
GRANT UPDATE (removed_at) ON public.assistant_kept TO authenticated;
GRANT ALL ON public.assistant_kept TO service_role;
ALTER TABLE public.assistant_kept ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read what the assistant keeps for them" ON public.assistant_kept
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
CREATE POLICY "Owners add to what the assistant keeps for them" ON public.assistant_kept
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()) AND removed_at IS NULL);
CREATE POLICY "Owners mark their own kept items removed or back" ON public.assistant_kept
  FOR UPDATE TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()))
  WITH CHECK (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_kept IS 'Things the assistant keeps for the owner inside the app: a note about a customer, a reminder (due_at), or a reply draft that was never sent. Nothing here leaves the app. removed_at set = discarded; rows are never deleted.';

GRANT SELECT (id, created_at, customer_name, customer_phone, vehicle, service, status, scheduled_start, ready_at, done_at, wave_invoice_id)
  ON public.jobs TO authenticated;

CREATE FUNCTION public.assistant_finish_job(p_job uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_prev text;
BEGIN
  IF NOT coalesce((SELECT public.is_owner()), false) THEN RAISE EXCEPTION 'not allowed'; END IF;
  SELECT status INTO v_prev FROM public.jobs WHERE id = p_job FOR UPDATE;
  IF v_prev IS NULL THEN RAISE EXCEPTION 'job not found'; END IF;
  IF v_prev = 'done' THEN RAISE EXCEPTION 'already finished'; END IF;
  UPDATE public.jobs SET status = 'done', done_at = now() WHERE id = p_job;
  RETURN v_prev;
END $$;
REVOKE ALL ON FUNCTION public.assistant_finish_job(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_finish_job(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.assistant_finish_job(uuid) IS 'Owner only. Marks one job done and returns the status it had, so it can be put back. Changes nothing else and sends nothing.';

CREATE FUNCTION public.assistant_reopen_job(p_job uuid, p_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce((SELECT public.is_owner()), false) THEN RAISE EXCEPTION 'not allowed'; END IF;
  IF p_status NOT IN ('booked', 'in_bay', 'drying', 'ready') THEN RAISE EXCEPTION 'not a status a job can be reopened to'; END IF;
  UPDATE public.jobs SET status = p_status, done_at = NULL WHERE id = p_job AND status = 'done';
  IF NOT FOUND THEN RAISE EXCEPTION 'job is not finished'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.assistant_reopen_job(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_reopen_job(uuid, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.assistant_reopen_job(uuid, text) IS 'Owner only. Puts a finished job back to the status it had before the assistant finished it. Only works on a job that is done.';