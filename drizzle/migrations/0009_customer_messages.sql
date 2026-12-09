CREATE TABLE public.customer_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('received','confirmed','rescheduled','declined','reminder_day_before','reminder_morning')),
  dedupe_key text NOT NULL UNIQUE,
  recipient_name text NOT NULL,
  recipient_phone text,
  contact_id text,
  appointment_id text,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','failed')),
  failure text,
  sent_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX customer_messages_created_at_idx ON public.customer_messages (created_at DESC);
GRANT SELECT ON public.customer_messages TO authenticated;
GRANT ALL ON public.customer_messages TO service_role;
ALTER TABLE public.customer_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read customer messages" ON public.customer_messages
  FOR SELECT TO authenticated USING ((SELECT public.is_owner()));