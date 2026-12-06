CREATE TABLE public.owner_allowlist (
  email text PRIMARY KEY CHECK (email = lower(email))
);
GRANT ALL ON public.owner_allowlist TO service_role;
ALTER TABLE public.owner_allowlist ENABLE ROW LEVEL SECURITY;

INSERT INTO public.owner_allowlist (email) VALUES
  ('derrick@topeliteauto.com'),
  ('topeliteauto01@gmail.com');

CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.owner_allowlist
    WHERE email = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$$;
REVOKE EXECUTE ON FUNCTION public.is_owner() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_owner() TO authenticated, service_role;