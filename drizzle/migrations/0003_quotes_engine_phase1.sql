CREATE TABLE public.quote_service_map (
  service text NOT NULL,
  size text NOT NULL CHECK (size IN ('car','suv','xl')),
  pricing_mode text NOT NULL CHECK (pricing_mode IN ('auto','manual')),
  wave_product_id text,
  label text,
  PRIMARY KEY (service, size),
  CHECK ((pricing_mode = 'auto' AND wave_product_id IS NOT NULL) OR (pricing_mode = 'manual' AND wave_product_id IS NULL))
);
GRANT SELECT ON public.quote_service_map TO authenticated;
GRANT ALL ON public.quote_service_map TO service_role;
ALTER TABLE public.quote_service_map ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read the quote map" ON public.quote_service_map FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

INSERT INTO public.quote_service_map (service, size, pricing_mode, wave_product_id, label) VALUES
('Full Detail','car','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2OTg3',NULL),
('Full Detail','suv','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2OTcx',NULL),
('Full Detail','xl','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0Nzk3MTc4',NULL),
('Interior Detail','car','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0Nzk3MzQ0',NULL),
('Interior Detail','suv','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA3MDY0',NULL),
('Interior Detail','xl','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA3MDk2',NULL),
('Exterior Detail','car','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0Nzk3NDk4',NULL),
('Exterior Detail','suv','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2ODM3',NULL),
('Exterior Detail','xl','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODA2ODcw',NULL),
('VIP Detail (Top Tier)','car','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODIyNTI0',NULL),
('VIP Detail (Top Tier)','suv','auto','QnVzaW5lc3M6NWJmOTkzNzMtZWMxNC00N2UzLWFhZDEtY2NhODY4Y2NiMDVkO1Byb2R1Y3Q6MTI0ODIyOTU4',NULL),
('VIP Detail (Top Tier)','xl','manual',NULL,'VIP Detail (Top Tier)'),
('Ceramic Coating','car','manual',NULL,'Ceramic coating'),
('Ceramic Coating','suv','manual',NULL,'Ceramic coating'),
('Ceramic Coating','xl','manual',NULL,'Ceramic coating'),
('Paint Protection Film (PPF)','car','manual',NULL,'Paint protection film'),
('Paint Protection Film (PPF)','suv','manual',NULL,'Paint protection film'),
('Paint Protection Film (PPF)','xl','manual',NULL,'Paint protection film'),
('Vinyl Wrap','car','manual',NULL,'Vinyl wrap'),
('Vinyl Wrap','suv','manual',NULL,'Vinyl wrap'),
('Vinyl Wrap','xl','manual',NULL,'Vinyl wrap'),
('Paint Correction','car','manual',NULL,'Paint correction'),
('Paint Correction','suv','manual',NULL,'Paint correction'),
('Paint Correction','xl','manual',NULL,'Paint correction'),
('Window Tint','car','manual',NULL,'Window tint'),
('Window Tint','suv','manual',NULL,'Window tint'),
('Window Tint','xl','manual',NULL,'Window tint'),
('Not sure — recommend something','car','manual',NULL,'Recommended work'),
('Not sure — recommend something','suv','manual',NULL,'Recommended work'),
('Not sure — recommend something','xl','manual',NULL,'Recommended work');

CREATE TABLE public.quote_send_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  quote_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.quote_send_tokens TO service_role;
ALTER TABLE public.quote_send_tokens ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.quote_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  action text NOT NULL,
  quote_ref text,
  payload_hash text,
  response jsonb
);
GRANT ALL ON public.quote_audit_log TO service_role;
ALTER TABLE public.quote_audit_log ENABLE ROW LEVEL SECURITY;