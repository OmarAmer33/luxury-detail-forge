ALTER TABLE public.jobs
  ADD COLUMN IF NOT EXISTS joined_at timestamptz,
  ADD COLUMN IF NOT EXISTS joined_link text,
  ADD COLUMN IF NOT EXISTS joined_car text;

ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_joined_link_check CHECK (joined_link IS NULL OR joined_link IN ('appointment', 'estimate')),
  ADD CONSTRAINT jobs_joined_car_check CHECK (joined_car IS NULL OR joined_car IN ('unknown', 'same'));

COMMENT ON COLUMN public.jobs.joined_at IS 'When a booking or accepted quote was joined to this already-open job by matching the customer. Null: nothing was joined.';
COMMENT ON COLUMN public.jobs.joined_link IS 'What was joined on: appointment (a booking joined a quote job) or estimate (a quote joined a booking job).';
COMMENT ON COLUMN public.jobs.joined_car IS 'Whether the cars could be compared at the join: unknown (one side named none) or same.';