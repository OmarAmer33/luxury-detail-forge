-- To undo: DROP TABLE public.wave_health;
CREATE TABLE public.wave_health (
  id text PRIMARY KEY DEFAULT 'wave' CHECK (id = 'wave'),
  checked_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz,
  failing_since timestamptz,
  fails_in_a_row integer NOT NULL DEFAULT 0,
  last_source text,
  last_stage text,
  last_status integer,
  last_message text,
  last_ms integer
);
GRANT ALL ON public.wave_health TO service_role;
ALTER TABLE public.wave_health ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.wave_health IS 'One row: whether the app can read Wave. Server-only (no policies on purpose).';