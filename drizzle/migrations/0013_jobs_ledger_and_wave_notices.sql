CREATE TABLE public.collection_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  deposit_small_cents integer CHECK (deposit_small_cents > 0),
  deposit_large_cents integer CHECK (deposit_large_cents > 0),
  deposit_threshold_cents integer CHECK (deposit_threshold_cents > 0),
  full_amount_over_share numeric CHECK (full_amount_over_share > 0 AND full_amount_over_share <= 1),
  deposit_prompt_status text CHECK (deposit_prompt_status IN ('booked','in_bay','drying','ready','done')),
  balance_prompt_status text CHECK (balance_prompt_status IN ('booked','in_bay','drying','ready','done')),
  account_cash text,
  account_card text,
  account_transfer text,
  account_other text,
  review_url text,
  notices_expected_since timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.collection_settings TO authenticated;
GRANT ALL ON public.collection_settings TO service_role;
ALTER TABLE public.collection_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read collection settings" ON public.collection_settings FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
INSERT INTO public.collection_settings (id, deposit_small_cents, deposit_large_cents, deposit_threshold_cents, full_amount_over_share, deposit_prompt_status, balance_prompt_status)
VALUES (true, 5000, 15000, 50000, 0.5, 'booked', 'done');

CREATE TABLE public.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  origin text NOT NULL CHECK (origin IN ('confirmed_request','accepted_quote','opened_job')),
  customer_name text NOT NULL,
  customer_phone text,
  customer_email text,
  vehicle text,
  service text,
  scheduled_start timestamptz,
  crm_appointment_id text UNIQUE,
  crm_contact_id text,
  wave_estimate_id text UNIQUE,
  wave_invoice_id text UNIQUE,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','in_bay','drying','ready','done')),
  in_bay_at timestamptz,
  drying_at timestamptz,
  ready_at timestamptz,
  done_at timestamptz
);
GRANT SELECT ON public.jobs TO authenticated;
GRANT ALL ON public.jobs TO service_role;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read jobs" ON public.jobs FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

CREATE TABLE public.job_money_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  job_id uuid REFERENCES public.jobs(id),
  amount_cents integer NOT NULL CHECK (amount_cents <> 0),
  method text NOT NULL CHECK (method IN ('cash','card','transfer','other','online')),
  taken_at timestamptz NOT NULL,
  recorded_by uuid,
  source text NOT NULL CHECK (source IN ('app','wave_notice')),
  event_key text NOT NULL UNIQUE,
  wave_id text,
  wave_object_id text,
  write_state text NOT NULL CHECK (write_state IN ('saving','saved','not_saved','unsure','received')),
  failure text,
  reverses uuid UNIQUE REFERENCES public.job_money_events(id),
  CHECK ((reverses IS NULL AND amount_cents > 0) OR (reverses IS NOT NULL AND amount_cents < 0))
);
CREATE INDEX job_money_events_job_id_idx ON public.job_money_events (job_id);
CREATE UNIQUE INDEX job_money_events_wave_id_idx ON public.job_money_events (wave_id) WHERE wave_id IS NOT NULL AND reverses IS NULL;
CREATE INDEX job_money_events_state_idx ON public.job_money_events (write_state);
GRANT SELECT ON public.job_money_events TO authenticated;
GRANT ALL ON public.job_money_events TO service_role;
ALTER TABLE public.job_money_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read money events" ON public.job_money_events FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

CREATE OR REPLACE FUNCTION public.job_money_events_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a money event is never removed; record a reversing event';
  END IF;
  IF NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
     OR NEW.method IS DISTINCT FROM OLD.method
     OR NEW.taken_at IS DISTINCT FROM OLD.taken_at
     OR NEW.source IS DISTINCT FROM OLD.source
     OR NEW.event_key IS DISTINCT FROM OLD.event_key
     OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by
     OR NEW.reverses IS DISTINCT FROM OLD.reverses
     OR (OLD.job_id IS NOT NULL AND NEW.job_id IS DISTINCT FROM OLD.job_id)
     OR (OLD.wave_id IS NOT NULL AND NEW.wave_id IS DISTINCT FROM OLD.wave_id) THEN
    RAISE EXCEPTION 'a money event is never edited; record a reversing event';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER job_money_events_guard BEFORE UPDATE OR DELETE ON public.job_money_events
FOR EACH ROW EXECUTE FUNCTION public.job_money_events_guard();

CREATE TABLE public.wave_writes (
  key text PRIMARY KEY,
  kind text NOT NULL,
  job_id uuid REFERENCES public.jobs(id),
  state text NOT NULL CHECK (state IN ('saving','saved','not_saved','unsure')),
  wave_id text,
  failure text,
  attempt_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wave_writes_job_id_idx ON public.wave_writes (job_id);
GRANT SELECT ON public.wave_writes TO authenticated;
GRANT ALL ON public.wave_writes TO service_role;
ALTER TABLE public.wave_writes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read wave writes" ON public.wave_writes FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

CREATE TABLE public.wave_notices (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('received','filed','noted','ignored','unread','failed')),
  detail text,
  job_id uuid REFERENCES public.jobs(id),
  wave_object_id text
);
CREATE INDEX wave_notices_received_idx ON public.wave_notices (received_at DESC);
CREATE INDEX wave_notices_job_id_idx ON public.wave_notices (job_id);
GRANT SELECT ON public.wave_notices TO authenticated;
GRANT ALL ON public.wave_notices TO service_role;
ALTER TABLE public.wave_notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read wave notices" ON public.wave_notices FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

CREATE TABLE public.wave_notice_refusals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL
);
CREATE INDEX wave_notice_refusals_at_idx ON public.wave_notice_refusals (at DESC);
GRANT SELECT ON public.wave_notice_refusals TO authenticated;
GRANT ALL ON public.wave_notice_refusals TO service_role;
ALTER TABLE public.wave_notice_refusals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read notice refusals" ON public.wave_notice_refusals FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

CREATE TABLE public.job_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.jobs(id),
  kind text NOT NULL CHECK (kind IN ('before','after')),
  path text NOT NULL UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_photos_job_id_idx ON public.job_photos (job_id);
GRANT SELECT ON public.job_photos TO authenticated;
GRANT ALL ON public.job_photos TO service_role;
ALTER TABLE public.job_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read job photos" ON public.job_photos FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

CREATE POLICY "Owners read job photo files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'job-photos' AND (SELECT public.is_owner()));
CREATE POLICY "Owners add job photo files" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'job-photos' AND (SELECT public.is_owner()));

ALTER TABLE public.customer_messages ADD COLUMN job_id uuid REFERENCES public.jobs(id);
CREATE INDEX customer_messages_job_id_idx ON public.customer_messages (job_id);
ALTER TABLE public.customer_messages DROP CONSTRAINT customer_messages_kind_check;
ALTER TABLE public.customer_messages ADD CONSTRAINT customer_messages_kind_check
  CHECK (kind IN ('received','confirmed','rescheduled','declined','reminder_day_before','reminder_morning','ready','review'));