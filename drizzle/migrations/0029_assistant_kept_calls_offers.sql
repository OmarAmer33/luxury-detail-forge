ALTER TABLE public.assistant_kept DROP CONSTRAINT assistant_kept_kind_check;
ALTER TABLE public.assistant_kept ADD CONSTRAINT assistant_kept_kind_check CHECK (kind = ANY (ARRAY['note'::text, 'reminder'::text, 'draft'::text, 'call'::text, 'offer'::text]));
ALTER TABLE public.assistant_kept DROP CONSTRAINT assistant_kept_check1;
ALTER TABLE public.assistant_kept ADD CONSTRAINT assistant_kept_check1 CHECK ((kind = ANY (ARRAY['reminder'::text, 'offer'::text])) OR (customer_name IS NOT NULL));