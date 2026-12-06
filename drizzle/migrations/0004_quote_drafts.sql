CREATE TABLE public.quote_drafts (
  owner_id uuid NOT NULL DEFAULT auth.uid(),
  inquiry_id text NOT NULL CHECK (char_length(inquiry_id) BETWEEN 1 AND 200),
  size text CHECK (size IN ('car','suv','xl')),
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, inquiry_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_drafts TO authenticated;
GRANT ALL ON public.quote_drafts TO service_role;
ALTER TABLE public.quote_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their drafts" ON public.quote_drafts FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners create their drafts" ON public.quote_drafts FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners update their drafts" ON public.quote_drafts FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners delete their drafts" ON public.quote_drafts FOR DELETE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));