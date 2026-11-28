BEGIN;

CREATE TABLE IF NOT EXISTS public.mercado_pago_sandbox_connections (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  application_id text NOT NULL,
  seller_id text NOT NULL CHECK (seller_id ~ '^[0-9]+$'),
  credentials text NOT NULL,
  expires_at timestamptz NOT NULL,
  connected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, seller_id)
);

CREATE TABLE IF NOT EXISTS public.mercado_pago_sandbox_oauth (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  state_hash text NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL,
  claimed boolean NOT NULL DEFAULT false
);

ALTER TABLE public.mercado_pago_sandbox_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercado_pago_sandbox_oauth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mercado_pago_sandbox_connections, public.mercado_pago_sandbox_oauth
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.mercado_pago_sandbox_connections, public.mercado_pago_sandbox_oauth TO service_role;

-- Consume only the latest claimed authorization. An older callback must not
-- overwrite credentials after a newer attempt starts.
CREATE OR REPLACE FUNCTION public.complete_mercado_pago_sandbox_oauth(
  p_tenant_id uuid,
  p_user_id uuid,
  p_state_hash text,
  p_application_id text,
  p_seller_id text,
  p_credentials text,
  p_expires_at timestamptz
) RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.mercado_pago_sandbox_oauth
    WHERE tenant_id = p_tenant_id AND user_id = p_user_id AND state_hash = p_state_hash
      AND claimed AND expires_at > now()
      AND EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE id = p_user_id AND tenant_id = p_tenant_id AND role = 'admin' AND is_active
      );
  IF NOT FOUND THEN
    RETURN 'expired';
  END IF;

  BEGIN
    INSERT INTO public.mercado_pago_sandbox_connections AS connection
      (tenant_id, application_id, seller_id, credentials, expires_at)
    VALUES (p_tenant_id, p_application_id, p_seller_id, p_credentials, p_expires_at)
    ON CONFLICT (tenant_id) DO UPDATE SET
      credentials = excluded.credentials,
      expires_at = excluded.expires_at,
      connected_at = now()
    WHERE connection.application_id = excluded.application_id
      AND connection.seller_id = excluded.seller_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN 'different_account';
  END;

  IF NOT FOUND THEN
    RETURN 'different_account';
  END IF;
  RETURN 'connected';
END;
$$;

REVOKE ALL ON FUNCTION public.complete_mercado_pago_sandbox_oauth(uuid, uuid, text, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_mercado_pago_sandbox_oauth(uuid, uuid, text, text, text, text, timestamptz)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
