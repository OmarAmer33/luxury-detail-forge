-- Owner app allow-list: the real people, 10 Dec 2026.
-- To reverse: DELETE FROM public.owner_allowlist
--   WHERE email IN ('topeliteautomarketing@gmail.com', 'blendmarketinggroup@gmail.com');
-- topeliteauto01@gmail.com was already an owner before this ran, and
-- rls-owner@example.com was not on the list, so neither needs undoing.
INSERT INTO public.owner_allowlist (email, support) VALUES
  ('topeliteauto01@gmail.com', false),
  ('topeliteautomarketing@gmail.com', false),
  ('blendmarketinggroup@gmail.com', true)
ON CONFLICT (email) DO UPDATE SET support = EXCLUDED.support;

DELETE FROM public.owner_allowlist WHERE email = 'rls-owner@example.com';