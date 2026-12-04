BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.checkout_live_installation
  ADD COLUMN gmail_address text,
  ADD COLUMN gmail_credentials text,
  ADD CONSTRAINT checkout_gmail_pair CHECK ((gmail_address IS NULL) = (gmail_credentials IS NULL));

ALTER TABLE public.checkout_email_jobs
  ADD COLUMN transport text CHECK (transport IN ('gmail', 'resend')),
  ADD COLUMN smtp_started boolean NOT NULL DEFAULT false;

ALTER TABLE public.checkout_test_installation
  ADD COLUMN mp_connection_disabled boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT checkout_mp_test_disconnected_paused CHECK (NOT mp_connection_disabled OR NOT accepting_orders);

CREATE FUNCTION public.checkout_disconnect_mercado_pago(p_tenant uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE is_test boolean := p_tenant = '11111111-1111-4111-8111-11111111be7e'::uuid;
BEGIN
  IF is_test THEN
    PERFORM 1 FROM public.checkout_test_installation WHERE tenant_id = p_tenant FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.checkout_live_installation WHERE tenant_id = p_tenant FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RETURN false; END IF;

  IF EXISTS (
    SELECT 1 FROM public.checkout_orders
    WHERE tenant_id = p_tenant AND (
      reserved OR status IN ('pending', 'review')
      OR (NOT is_test AND fulfillment <> 'delivered' AND status IN ('paid', 'partially_refunded'))
    )
  ) THEN
    RETURN false;
  END IF;

  IF is_test THEN
    UPDATE public.checkout_test_installation
      SET accepting_orders = false, mp_test_credentials = NULL, mp_connection_disabled = true
      WHERE tenant_id = p_tenant;
  ELSE
    UPDATE public.checkout_live_installation
      SET accepting_orders = false, mp_live_credentials = NULL
      WHERE tenant_id = p_tenant;
  END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.checkout_disconnect_mercado_pago(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_disconnect_mercado_pago(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
