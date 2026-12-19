REVOKE INSERT ON public.assistant_actions, public.assistant_confirmations, public.assistant_kept FROM authenticated;
REVOKE UPDATE (removed_at) ON public.assistant_kept FROM authenticated;
CREATE TABLE public.assistant_undo_claims (
  action_id uuid PRIMARY KEY REFERENCES public.assistant_actions(id),
  owner_id uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.assistant_undo_claims ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.assistant_undo_claims TO authenticated;
GRANT ALL ON public.assistant_undo_claims TO service_role;
CREATE POLICY "Owners read their own undo claims" ON public.assistant_undo_claims FOR SELECT TO authenticated
 USING (owner_id = (select auth.uid()) AND (select public.is_owner()));
COMMENT ON TABLE public.assistant_undo_claims IS 'Server-only claim before taking an action back. One per action prevents concurrent undo. Kept after a successful reversal; released only when the reversal failed before completion.';