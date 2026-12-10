CREATE OR REPLACE FUNCTION public.owner_app_started_at()
RETURNS timestamptz
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT CASE WHEN public.is_owner() THEN (
    SELECT min(p.welcome_seen_at)
    FROM public.owner_preferences p
    JOIN auth.users u ON u.id = p.owner_id
    JOIN public.owner_allowlist a ON a.email = lower(u.email)
    WHERE a.support = false
  ) END
$$;
REVOKE ALL ON FUNCTION public.owner_app_started_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_app_started_at() TO authenticated, service_role;