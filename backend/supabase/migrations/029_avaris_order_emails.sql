BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.checkout_orders
  ADD COLUMN carrier text CHECK (carrier IS NULL OR char_length(btrim(carrier)) BETWEEN 1 AND 80);

ALTER TABLE public.checkout_live_installation
  ADD COLUMN email_notifications_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.checkout_email_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.checkout_orders(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('purchase_confirmed', 'order_shipped')),
  occurred_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  first_attempt_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  payload jsonb,
  provider_id text,
  last_error text,
  UNIQUE (order_id, event)
);

CREATE INDEX checkout_email_jobs_due ON public.checkout_email_jobs (next_attempt_at, id)
  WHERE state = 'pending';

ALTER TABLE public.checkout_email_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.checkout_email_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.checkout_email_jobs TO service_role;

CREATE FUNCTION public.enqueue_avaris_checkout_email() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'paid' OR NEW.sale_id IS NULL OR NEW.provider_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.checkout_live_installation AS installation
    WHERE installation.tenant_id = NEW.tenant_id AND installation.email_notifications_enabled
  ) THEN
    RETURN NEW;
  END IF;

  IF OLD.status <> 'paid' THEN
    INSERT INTO public.checkout_email_jobs (order_id, event, occurred_at)
      VALUES (NEW.id, 'purchase_confirmed', coalesce(NEW.provider_updated_at, now()))
      ON CONFLICT (order_id, event) DO NOTHING;
  END IF;

  IF OLD.fulfillment = 'preparing' AND NEW.fulfillment = 'shipped'
    AND NEW.carrier IS NOT NULL AND char_length(btrim(NEW.tracking)) > 0 THEN
    INSERT INTO public.checkout_email_jobs (order_id, event, occurred_at)
      VALUES (NEW.id, 'order_shipped', now())
      ON CONFLICT (order_id, event) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.enqueue_avaris_checkout_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_avaris_checkout_email() TO service_role;

CREATE TRIGGER enqueue_avaris_checkout_email
  AFTER UPDATE OF status, fulfillment ON public.checkout_orders
  FOR EACH ROW WHEN (
    NEW.tenant_id = '37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06'::uuid
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.fulfillment IS DISTINCT FROM NEW.fulfillment)
  ) EXECUTE FUNCTION public.enqueue_avaris_checkout_email();

CREATE FUNCTION public.claim_avaris_checkout_emails() RETURNS SETOF public.checkout_email_jobs
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.checkout_live_installation
    WHERE tenant_id = '37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06'::uuid AND email_notifications_enabled
  ) THEN
    RETURN;
  END IF;

  -- Stop ambiguous retries before the provider's 24-hour idempotency window ends.
  UPDATE public.checkout_email_jobs SET state = 'failed', last_error = 'retry_limit',
    payload = NULL, lease_until = NULL, lease_token = NULL
    WHERE state = 'pending' AND (lease_until IS NULL OR lease_until <= now())
      AND (attempts >= 8 OR first_attempt_at <= now() - interval '23 hours');

  RETURN QUERY
    WITH due AS (
      SELECT job.id FROM public.checkout_email_jobs AS job
      WHERE job.state = 'pending' AND job.next_attempt_at <= now()
        AND (job.lease_until IS NULL OR job.lease_until <= now())
        AND (job.event = 'purchase_confirmed' OR NOT EXISTS (
          SELECT 1 FROM public.checkout_email_jobs AS purchase
          WHERE purchase.order_id = job.order_id
            AND purchase.event = 'purchase_confirmed' AND purchase.state = 'pending'
        ))
      ORDER BY job.next_attempt_at, job.id LIMIT 5 FOR UPDATE OF job SKIP LOCKED
    )
    UPDATE public.checkout_email_jobs AS job SET
      attempts = job.attempts + 1, first_attempt_at = coalesce(job.first_attempt_at, now()),
      lease_until = now() + interval '2 minutes', lease_token = gen_random_uuid()
      FROM due WHERE job.id = due.id
      RETURNING job.*;
END $$;

REVOKE ALL ON FUNCTION public.claim_avaris_checkout_emails() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_avaris_checkout_emails() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
