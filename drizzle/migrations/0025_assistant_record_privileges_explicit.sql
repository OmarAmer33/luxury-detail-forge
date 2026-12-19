REVOKE ALL ON public.assistant_actions, public.assistant_confirmations, public.assistant_kept, public.assistant_undo_claims FROM PUBLIC, anon, authenticated;
REVOKE UPDATE (removed_at) ON public.assistant_kept FROM authenticated;
GRANT SELECT ON public.assistant_actions, public.assistant_confirmations, public.assistant_kept, public.assistant_undo_claims TO authenticated;
GRANT ALL ON public.assistant_actions, public.assistant_confirmations, public.assistant_kept, public.assistant_undo_claims TO service_role;
CREATE INDEX assistant_undo_claims_conversation_idx ON public.assistant_undo_claims(conversation_id);
CREATE INDEX assistant_undo_claims_owner_idx ON public.assistant_undo_claims(owner_id);