CREATE TABLE public.owner_set_prices (
  owner_id uuid NOT NULL DEFAULT auth.uid(),
  inquiry_id text NOT NULL CHECK (char_length(inquiry_id) BETWEEN 1 AND 200),
  line_key text NOT NULL CHECK (char_length(line_key) BETWEEN 1 AND 10),
  line_name text NOT NULL CHECK (char_length(line_name) BETWEEN 1 AND 200),
  service text CHECK (service IS NULL OR char_length(service) <= 200),
  size text CHECK (size IN ('car','suv','xl')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  unit_cents integer NOT NULL CHECK (unit_cents >= 0),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, inquiry_id, line_key)
);
COMMENT ON TABLE public.owner_set_prices IS 'Prices the owner typed himself. Kept indefinitely (no delete policy) as the record a later pricing pass can learn from.';
GRANT SELECT, INSERT, UPDATE ON public.owner_set_prices TO authenticated;
GRANT ALL ON public.owner_set_prices TO service_role;
ALTER TABLE public.owner_set_prices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their set prices" ON public.owner_set_prices FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners record set prices" ON public.owner_set_prices FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
CREATE POLICY "Owners update set prices" ON public.owner_set_prices FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT public.is_owner()));
INSERT INTO public.owner_set_prices (owner_id, inquiry_id, line_key, line_name, size, quantity, unit_cents, set_at)
SELECT d.owner_id, d.inquiry_id, l->>'key', l->>'name', d.size, COALESCE((l->>'quantity')::int, 1), (l->>'unitCents')::int, d.updated_at
FROM public.quote_drafts d, jsonb_array_elements(d.lines) l
WHERE l->>'source' = 'owner' AND jsonb_typeof(l->'unitCents') = 'number'
ON CONFLICT DO NOTHING;