CREATE TABLE public.owner_preferences (
  owner_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  welcome_seen_at timestamptz
);
GRANT SELECT, INSERT, UPDATE ON public.owner_preferences TO authenticated;
GRANT ALL ON public.owner_preferences TO service_role;
ALTER TABLE public.owner_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their preferences" ON public.owner_preferences FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners create their preferences" ON public.owner_preferences FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners update their preferences" ON public.owner_preferences FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));

CREATE TABLE public.owner_sent_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('reply','quote')),
  recipient_name text NOT NULL,
  recipient_detail text,
  body text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX owner_sent_activity_owner_time_idx ON public.owner_sent_activity (owner_id, sent_at DESC);
GRANT SELECT, INSERT ON public.owner_sent_activity TO authenticated;
GRANT ALL ON public.owner_sent_activity TO service_role;
ALTER TABLE public.owner_sent_activity ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their sent activity" ON public.owner_sent_activity FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners record their sent activity" ON public.owner_sent_activity FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));