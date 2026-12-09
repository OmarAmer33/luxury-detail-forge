ALTER TABLE public.booking_submissions
  ADD COLUMN IF NOT EXISTS crm_synced boolean,
  ADD COLUMN IF NOT EXISTS crm_failure text,
  ADD COLUMN IF NOT EXISTS email_sent boolean,
  ADD COLUMN IF NOT EXISTS email_failure text,
  ADD COLUMN IF NOT EXISTS owner_sms_sent boolean,
  ADD COLUMN IF NOT EXISTS owner_sms_failure text,
  ADD COLUMN IF NOT EXISTS slot_conflict boolean,
  ADD COLUMN IF NOT EXISTS delivery_recorded_at timestamptz;

COMMENT ON COLUMN public.booking_submissions.crm_synced IS 'NULL = outcome never recorded (older rows); false = the appointment was not created.';

GRANT SELECT (id, created_at, name, phone, vehicle, service, preferred_date, preferred_time,
              crm_synced, email_sent, slot_conflict, delivery_recorded_at)
  ON public.booking_submissions TO authenticated;

CREATE POLICY "Owners read booking outcomes"
  ON public.booking_submissions FOR SELECT TO authenticated
  USING ((SELECT public.is_owner()));

CREATE INDEX IF NOT EXISTS booking_submissions_created_at_idx
  ON public.booking_submissions (created_at DESC);