ALTER TABLE public.booking_submissions
  ADD COLUMN IF NOT EXISTS customer_text_sent boolean,
  ADD COLUMN IF NOT EXISTS customer_text_failure text;

COMMENT ON COLUMN public.booking_submissions.customer_text_sent IS 'NULL = never recorded (older rows, quote requests); false = the "we got your request" text did not go, see customer_text_failure.';
COMMENT ON COLUMN public.booking_submissions.customer_text_failure IS 'Why the customer text did not go: disabled, no_consent, held_back, or a failure.';

-- Owner reads run as the signed-in owner under the owner-only policy, and this
-- table is granted column by column. These are the columns the owner app reads:
-- without kind the booking check is refused outright, and without kind, status
-- and email the website quote requests cannot be listed.
GRANT SELECT (kind, status, email, email_failure, owner_sms_sent, owner_sms_failure,
              customer_text_sent, customer_text_failure)
  ON public.booking_submissions TO authenticated;