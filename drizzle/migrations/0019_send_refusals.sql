-- To undo: DROP FUNCTION public.note_send_refusal(text, text, text, text, text); DROP TABLE public.send_refusals;
CREATE TABLE public.send_refusals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'email')),
  destination text NOT NULL,
  reason text NOT NULL,
  ref text NOT NULL DEFAULT '',
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  times integer NOT NULL DEFAULT 1,
  UNIQUE (kind, channel, destination, ref)
);
CREATE INDEX send_refusals_last_at_idx ON public.send_refusals (last_at DESC);
GRANT ALL ON public.send_refusals TO service_role;
ALTER TABLE public.send_refusals ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.send_refusals IS 'Messages the send allow-list (SEND_ALLOWLIST) refused before any provider was called. Server-only (no policies on purpose); the owner app reads it through an owner-checked server function.';

CREATE FUNCTION public.note_send_refusal(p_kind text, p_channel text, p_destination text, p_reason text, p_ref text)
RETURNS void
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO public.send_refusals (kind, channel, destination, reason, ref)
  VALUES (p_kind, p_channel, p_destination, p_reason, coalesce(p_ref, ''))
  ON CONFLICT (kind, channel, destination, ref)
  DO UPDATE SET last_at = now(), times = public.send_refusals.times + 1, reason = excluded.reason;
$$;
REVOKE ALL ON FUNCTION public.note_send_refusal(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_send_refusal(text, text, text, text, text) TO service_role;