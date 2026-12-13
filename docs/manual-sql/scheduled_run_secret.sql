-- Run once, by hand, on the live database. Not a migration: the migration
-- tool refuses SQL that reads the secure store. Safe to run again.
-- To undo: DROP FUNCTION public.scheduled_run_secret();
--
-- Lets the app's server read the secret the database timer sends as
-- x-run-secret. It creates nothing in the secure store and does not touch
-- pg_cron, pg_net or the timer.
CREATE OR REPLACE FUNCTION public.scheduled_run_secret()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.decrypted_secret
  FROM vault.decrypted_secrets AS s
  WHERE s.name = 'scheduled_run_secret'
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.scheduled_run_secret() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.scheduled_run_secret() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_run_secret() TO service_role;
COMMENT ON FUNCTION public.scheduled_run_secret() IS
  'Server-only: the secret /api/public/scheduled-run expects. service_role may execute; nobody else.';

-- Check afterwards (shows who may run it, never the value):
--   SELECT r.rolname, has_function_privilege(r.rolname, 'public.scheduled_run_secret()', 'EXECUTE')
--   FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated', 'service_role');
-- Expect: anon false, authenticated false, service_role true.
