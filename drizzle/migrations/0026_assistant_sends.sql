CREATE TABLE public.assistant_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES public.assistant_conversations(id),
  message_id uuid,
  kind text NOT NULL CHECK (kind IN ('text','quote')),
  channel text NOT NULL CHECK (channel IN ('sms','email')),
  recipient_name text NOT NULL,
  recipient text NOT NULL,
  body text NOT NULL,
  basis text CHECK (basis IN ('open_quote','website_booking','owner_sent_quote')),
  outcome text NOT NULL DEFAULT 'started' CHECK (outcome IN ('started','sent','held','off','skipped','failed','unsure')),
  reason text,
  wave_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX assistant_sends_owner_created_idx ON public.assistant_sends (owner_id, created_at DESC);
CREATE INDEX assistant_sends_conversation_idx ON public.assistant_sends (conversation_id);
REVOKE ALL ON public.assistant_sends FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.assistant_sends TO authenticated;
GRANT ALL ON public.assistant_sends TO service_role;
ALTER TABLE public.assistant_sends ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own assistant sends" ON public.assistant_sends
  FOR SELECT TO authenticated USING (owner_id = auth.uid() AND public.is_owner());