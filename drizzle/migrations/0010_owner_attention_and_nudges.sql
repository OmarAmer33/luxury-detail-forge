ALTER TABLE public.owner_allowlist ADD COLUMN support boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.owner_allowlist.support IS 'True for a support/testing login. Its opens never count as the owner having seen something.';
UPDATE public.owner_allowlist SET support = true WHERE email = 'omar@priklpay.com';

CREATE OR REPLACE FUNCTION public.is_support_owner()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE((
    SELECT support FROM public.owner_allowlist
    WHERE email = lower(coalesce(auth.jwt() ->> 'email', ''))
  ), false)
$$;
REVOKE EXECUTE ON FUNCTION public.is_support_owner() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_support_owner() TO authenticated, service_role;

CREATE TABLE public.owner_app_opens (
  owner_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  support boolean NOT NULL DEFAULT public.is_support_owner(),
  last_opened_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.owner_app_opens TO authenticated;
GRANT ALL ON public.owner_app_opens TO service_role;
ALTER TABLE public.owner_app_opens ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read app opens" ON public.owner_app_opens FOR SELECT TO authenticated
  USING ((SELECT public.is_owner()));
CREATE POLICY "Owners record their app open" ON public.owner_app_opens FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()) AND support = (SELECT public.is_support_owner()));
CREATE POLICY "Owners update their app open" ON public.owner_app_opens FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()) AND support = (SELECT public.is_support_owner()));

CREATE TABLE public.owner_item_opens (
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  item_key text NOT NULL CHECK (char_length(item_key) BETWEEN 3 AND 300),
  support boolean NOT NULL DEFAULT public.is_support_owner(),
  first_opened_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, item_key)
);
CREATE INDEX owner_item_opens_first_opened_idx ON public.owner_item_opens (first_opened_at DESC);
GRANT SELECT, INSERT ON public.owner_item_opens TO authenticated;
GRANT ALL ON public.owner_item_opens TO service_role;
ALTER TABLE public.owner_item_opens ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read item opens" ON public.owner_item_opens FOR SELECT TO authenticated
  USING ((SELECT public.is_owner()));
CREATE POLICY "Owners record their item open" ON public.owner_item_opens FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()) AND support = (SELECT public.is_support_owner()));

CREATE TABLE public.owner_nudges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_key text NOT NULL,
  rule text NOT NULL CHECK (rule IN ('request_unseen','request_day_before','request_two_hours','request_started','message_waiting','accepted_unbooked')),
  dedupe_key text NOT NULL UNIQUE,
  about_name text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','failed')),
  failure text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX owner_nudges_created_at_idx ON public.owner_nudges (created_at DESC);
GRANT SELECT ON public.owner_nudges TO authenticated;
GRANT ALL ON public.owner_nudges TO service_role;
ALTER TABLE public.owner_nudges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read nudges" ON public.owner_nudges FOR SELECT TO authenticated
  USING ((SELECT public.is_owner()));

CREATE TABLE public.scheduled_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  gap_minutes integer,
  summary jsonb
);
CREATE INDEX scheduled_runs_started_at_idx ON public.scheduled_runs (started_at DESC);
GRANT SELECT ON public.scheduled_runs TO authenticated;
GRANT ALL ON public.scheduled_runs TO service_role;
ALTER TABLE public.scheduled_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read scheduled runs" ON public.scheduled_runs FOR SELECT TO authenticated
  USING ((SELECT public.is_owner()));