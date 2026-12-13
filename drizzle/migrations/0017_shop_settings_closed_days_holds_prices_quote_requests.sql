-- 13 Dec 2026. Additive only: the published site keeps working unchanged.
-- To reverse: stop using these tables/column (nothing existing was altered).

CREATE TABLE public.closed_dates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  closed_on date NOT NULL UNIQUE,
  every_year boolean NOT NULL DEFAULT false,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.closed_dates TO anon, authenticated;
GRANT INSERT, DELETE ON public.closed_dates TO authenticated;
GRANT ALL ON public.closed_dates TO service_role;
ALTER TABLE public.closed_dates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read closed days" ON public.closed_dates
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Owners add closed days" ON public.closed_dates
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_owner()));
CREATE POLICY "Owners remove closed days" ON public.closed_dates
  FOR DELETE TO authenticated USING ((SELECT public.is_owner()));
INSERT INTO public.closed_dates (closed_on, every_year, reason) VALUES
  ('2026-12-25', true, 'Christmas Day'),
  ('2027-01-01', true, 'New Year''s Day');

CREATE TABLE public.service_holds (
  name text PRIMARY KEY,
  match_words text[] NOT NULL,
  reason text NOT NULL,
  on_hold boolean NOT NULL DEFAULT true,
  changed_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.service_holds TO authenticated;
GRANT ALL ON public.service_holds TO service_role;
ALTER TABLE public.service_holds ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read service holds" ON public.service_holds
  FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
CREATE POLICY "Owners change service holds" ON public.service_holds
  FOR UPDATE TO authenticated USING ((SELECT public.is_owner())) WITH CHECK ((SELECT public.is_owner()));
INSERT INTO public.service_holds (name, match_words, reason) VALUES
  ('Paintless Dent Removal', ARRAY['pdr','dent','dents','paintless'],
   'Nobody to do this work right now. You''re looking for a new person.');

CREATE TABLE public.stated_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL UNIQUE,
  applies_to text NOT NULL,
  size text CHECK (size IS NULL OR size IN ('car','suv','xl')),
  unit_cents integer NOT NULL CHECK (unit_cents > 0),
  stated_on date NOT NULL,
  note text NOT NULL DEFAULT ''
);
GRANT SELECT ON public.stated_prices TO authenticated;
GRANT ALL ON public.stated_prices TO service_role;
ALTER TABLE public.stated_prices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read stated prices" ON public.stated_prices
  FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
INSERT INTO public.stated_prices (label, applies_to, size, unit_cents, stated_on, note) VALUES
  ('5-Year Ceramic Coating', 'ceramic', NULL, 120000, '2026-12-13', 'Confirmed by Derrick'),
  ('2-Year Ceramic Coating', 'ceramic', NULL, 95000, '2026-12-13', 'Confirmed by Derrick'),
  ('Powder Coat Rims', 'powder coat', NULL, 16000, '2026-12-13', 'Confirmed by Derrick'),
  ('Vinyl Wrap', 'vinyl wrap', 'xl', 300000, '2026-12-13', 'Confirmed by Derrick for the largest size');

ALTER TABLE public.booking_submissions
  ADD COLUMN kind text NOT NULL DEFAULT 'booking' CHECK (kind IN ('booking','quote'));
CREATE INDEX booking_submissions_kind_created_idx ON public.booking_submissions (kind, created_at DESC);
