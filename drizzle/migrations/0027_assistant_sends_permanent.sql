CREATE OR REPLACE FUNCTION public.assistant_sends_keep()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assistant_sends rows are permanent';
  END IF;
  IF OLD.outcome <> 'started' OR NEW.outcome = 'started' THEN
    RAISE EXCEPTION 'a send''s outcome is written once';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.channel IS DISTINCT FROM OLD.channel
     OR NEW.recipient_name IS DISTINCT FROM OLD.recipient_name
     OR NEW.recipient IS DISTINCT FROM OLD.recipient
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.basis IS DISTINCT FROM OLD.basis
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'only a send''s outcome can be written after it starts';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.assistant_sends_keep() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER assistant_sends_keep
  BEFORE UPDATE OR DELETE ON public.assistant_sends
  FOR EACH ROW EXECUTE FUNCTION public.assistant_sends_keep();

DROP POLICY "Owners read their own assistant sends" ON public.assistant_sends;
CREATE POLICY "Owners read their own assistant sends" ON public.assistant_sends
  FOR SELECT TO authenticated
  USING (owner_id = (select auth.uid()) AND (select public.is_owner()));