BEGIN;

-- La tabla ya tiene RLS y solo admite acceso desde el servidor (migración 024).
ALTER TABLE public.checkout_test_installation
  ADD COLUMN IF NOT EXISTS mp_test_credentials text;

NOTIFY pgrst, 'reload schema';
COMMIT;
