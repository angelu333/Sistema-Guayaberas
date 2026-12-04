-- Habilita la configuracion de cobros para la tienda oficial de Betel.
-- La tienda se instala con los cobros apagados y el stock existente se conserva.
BEGIN;

CREATE TABLE public.checkout_live_installation (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id)
    CHECK (tenant_id='98cb8d7c-202e-4cf0-857f-601abfe6b5ac'::uuid),
  location_id uuid REFERENCES public.ubicaciones(id),
  shipping_cents integer NOT NULL DEFAULT 0 CHECK (shipping_cents BETWEEN 0 AND 100000),
  accepting_orders boolean NOT NULL DEFAULT false,
  mp_live_credentials text,
  first_enabled_at timestamptz,
  CHECK (NOT accepting_orders OR
    (location_id IS NOT NULL AND mp_live_credentials IS NOT NULL))
);
ALTER TABLE public.checkout_live_installation ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_live_installation FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE ON public.checkout_live_installation TO service_role;

CREATE INDEX checkout_reservations_stock ON public.checkout_reservations(variant_id,location_id);

INSERT INTO public.checkout_live_installation(tenant_id)
  SELECT id FROM public.tenants WHERE id='98cb8d7c-202e-4cf0-857f-601abfe6b5ac'::uuid AND slug='guayaberas-betel';

CREATE FUNCTION public.checkout_record_first_activation() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.first_enabled_at := coalesce(OLD.first_enabled_at,
    CASE WHEN NEW.accepting_orders THEN now() END);
  RETURN NEW;
END $$;
CREATE TRIGGER checkout_live_activation BEFORE UPDATE ON public.checkout_live_installation
FOR EACH ROW EXECUTE FUNCTION public.checkout_record_first_activation();
REVOKE ALL ON FUNCTION public.checkout_record_first_activation() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.checkout_reserve_for_store(
  p_tenant uuid, p_id uuid, p_request_hash text, p_items jsonb, p_buyer jsonb, p_expected_total_cents integer
) RETURNS public.checkout_orders LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_config record;
  v_order public.checkout_orders;
  v_item record;
  v_variant record;
  v_stock integer;
  v_reserved integer;
  v_subtotal integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_postal_code text := p_buyer->>'postalCode';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 12));
  SELECT * INTO v_order FROM public.checkout_orders WHERE id = p_id;
  IF FOUND THEN
    IF v_order.tenant_id IS DISTINCT FROM p_tenant OR v_order.request_hash IS DISTINCT FROM p_request_hash THEN RAISE EXCEPTION 'Pedido diferente'; END IF;
    RETURN v_order;
  END IF;
  IF p_tenant='11111111-1111-4111-8111-11111111be7e'::uuid THEN
    SELECT tenant_id,location_id,shipping_cents,postal_codes,accepting_orders INTO STRICT v_config
      FROM public.checkout_test_installation WHERE tenant_id=p_tenant FOR SHARE;
    IF (v_postal_code = ANY(v_config.postal_codes)) IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Envio no disponible';
    END IF;
  ELSE
    SELECT tenant_id,location_id,shipping_cents,accepting_orders INTO STRICT v_config
      FROM public.checkout_live_installation WHERE tenant_id=p_tenant FOR SHARE;
    PERFORM 1 FROM public.ubicaciones
      WHERE id=v_config.location_id AND tenant_id=p_tenant AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Sucursal de envio no disponible'; END IF;
  END IF;
  IF NOT v_config.accepting_orders OR (v_postal_code ~ '^[0-9]{5}$') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Envio no disponible';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Carrito invalido'; END IF;
  FOR v_item IN SELECT (x->>'variantId')::uuid AS variant_id,
      sum((x->>'quantity')::integer)::integer AS qty
      FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1
  LOOP
    IF v_item.qty NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Cantidad invalida'; END IF;
    SELECT v.sale_price, p.name, v.sku INTO STRICT v_variant
      FROM public.variantes_producto v JOIN public.productos p ON p.id = v.product_id
      WHERE v.id = v_item.variant_id AND v.tenant_id = v_config.tenant_id
        AND p.tenant_id = v_config.tenant_id AND v.is_active AND p.is_active FOR SHARE OF v,p;
    IF v_variant.sale_price <= 0 THEN RAISE EXCEPTION 'Precio invalido'; END IF;
    -- Same lock as inventory movements, including POS and transfers.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_item.variant_id::text || '/' || v_config.location_id::text, 0));
    SELECT quantity INTO v_stock FROM public.existencias
      WHERE variant_id = v_item.variant_id AND location_id = v_config.location_id
        AND tenant_id = p_tenant FOR UPDATE;
    SELECT coalesce(sum(quantity),0)::integer INTO v_reserved FROM public.checkout_reservations
      WHERE variant_id = v_item.variant_id AND location_id = v_config.location_id;
    IF coalesce(v_stock,0) - v_reserved < v_item.qty THEN RAISE EXCEPTION 'Existencia insuficiente'; END IF;
    v_subtotal := v_subtotal + round(v_variant.sale_price * 100)::integer * v_item.qty;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'variantId',v_item.variant_id,'title',v_variant.name || ' · ' || v_variant.sku,
      'unitCents',round(v_variant.sale_price*100)::integer,'quantity',v_item.qty));
  END LOOP;
  IF v_subtotal > 10000000 THEN RAISE EXCEPTION 'Total demasiado alto'; END IF;
  IF v_subtotal+v_config.shipping_cents IS DISTINCT FROM p_expected_total_cents THEN
    RAISE EXCEPTION 'El precio o el envio cambiaron. Revisar el total antes de continuar';
  END IF;
  INSERT INTO public.checkout_orders(id,tenant_id,location_id,request_hash,buyer,items,
    subtotal_cents,shipping_cents,total_cents)
    VALUES(p_id,v_config.tenant_id,v_config.location_id,p_request_hash,p_buyer,v_items,
      v_subtotal,v_config.shipping_cents,v_subtotal+v_config.shipping_cents)
    RETURNING * INTO v_order;
  INSERT INTO public.checkout_reservations(order_id,variant_id,location_id,quantity)
    SELECT p_id,(x->>'variantId')::uuid,v_config.location_id,(x->>'quantity')::integer
    FROM jsonb_array_elements(v_items) x;
  RETURN v_order;
END $$;

REVOKE ALL ON FUNCTION public.checkout_reserve_for_store(uuid,uuid,text,jsonb,jsonb,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_reserve_for_store(uuid,uuid,text,jsonb,jsonb,integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.checkout_reserve(
  p_id uuid, p_request_hash text, p_items jsonb, p_buyer jsonb, p_expected_total_cents integer
) RETURNS public.checkout_orders LANGUAGE sql SET search_path = '' AS $$
  SELECT public.checkout_reserve_for_store('11111111-1111-4111-8111-11111111be7e'::uuid,
    p_id,p_request_hash,p_items,p_buyer,p_expected_total_cents);
$$;

CREATE FUNCTION public.checkout_reserve_live(
  p_id uuid, p_request_hash text, p_items jsonb, p_buyer jsonb, p_expected_total_cents integer
) RETURNS public.checkout_orders LANGUAGE sql SET search_path = '' AS $$
  SELECT public.checkout_reserve_for_store('98cb8d7c-202e-4cf0-857f-601abfe6b5ac'::uuid,
    p_id,p_request_hash,p_items,p_buyer,p_expected_total_cents);
$$;
REVOKE ALL ON FUNCTION public.checkout_reserve_live(uuid,text,jsonb,jsonb,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_reserve_live(uuid,text,jsonb,jsonb,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.checkout_apply_payment(
  p_id uuid, p_provider_id text, p_status text, p_updated_at timestamptz, p_webhook boolean
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_order public.checkout_orders; v_item jsonb; v_sale uuid;
BEGIN
  SELECT * INTO STRICT v_order FROM public.checkout_orders WHERE id = p_id FOR UPDATE;
  IF v_order.provider_id IS DISTINCT FROM p_provider_id THEN RAISE EXCEPTION 'Cobro diferente'; END IF;
  IF v_order.provider_updated_at IS NOT NULL AND p_updated_at < v_order.provider_updated_at THEN RETURN; END IF;
  IF v_order.status='refunded' AND p_status<>'refunded' THEN RETURN; END IF;
  IF v_order.status='partially_refunded' AND p_status IN ('paid','pending','rejected','cancelled') THEN RETURN; END IF;
  IF p_status NOT IN ('pending','paid','rejected','cancelled','refunded','partially_refunded','review') THEN
    RAISE EXCEPTION 'Estado desconocido';
  END IF;
  IF v_order.sale_id IS NOT NULL AND p_status IN ('pending','rejected','cancelled') THEN RETURN; END IF;
  -- Stock locks are acquired in the same variant order used during reservation.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_order.items) ORDER BY value->>'variantId' LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended((v_item->>'variantId') || '/' || v_order.location_id::text, 0));
  END LOOP;
  IF p_status='partially_refunded' AND v_order.sale_id IS NULL THEN
    UPDATE public.checkout_orders SET status='review',checked_at=now() WHERE id=p_id;
    RETURN;
  END IF;
  IF p_status = 'paid' AND v_order.sale_id IS NULL THEN
    IF NOT v_order.reserved THEN
      UPDATE public.checkout_orders SET status='review',checked_at=now() WHERE id=p_id;
      RETURN;
    END IF;
    DELETE FROM public.checkout_reservations WHERE order_id=p_id;
    INSERT INTO public.ventas(tenant_id,ticket_number,location_id,subtotal,shipping_amount,total,status,notes)
      VALUES(v_order.tenant_id,'WEB-' || p_id::text,v_order.location_id,
        v_order.subtotal_cents/100.0,v_order.shipping_cents/100.0,
        v_order.total_cents/100.0,'completed',
        CASE WHEN v_order.tenant_id='11111111-1111-4111-8111-11111111be7e'::uuid THEN 'Catalogo · Mercado Pago · PRUEBA'
          ELSE 'Catálogo · Mercado Pago' END)
      RETURNING id INTO v_sale;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_order.items) LOOP
      INSERT INTO public.detalle_ventas(tenant_id,sale_id,variant_id,quantity,unit_price,subtotal)
        VALUES(v_order.tenant_id,v_sale,(v_item->>'variantId')::uuid,(v_item->>'quantity')::integer,
          (v_item->>'unitCents')::integer/100.0,
          (v_item->>'unitCents')::integer*(v_item->>'quantity')::integer/100.0);
      INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity,reason)
        VALUES(v_order.tenant_id,(v_item->>'variantId')::uuid,v_order.location_id,'VENTA',
          (v_item->>'quantity')::integer,'Pedido WEB-' || p_id::text);
    END LOOP;
    INSERT INTO public.pagos_venta(tenant_id,sale_id,method,amount)
      VALUES(v_order.tenant_id,v_sale,'card',v_order.total_cents/100.0);
    UPDATE public.checkout_orders SET sale_id=v_sale,reserved=false WHERE id=p_id;
  ELSIF p_status IN ('rejected','cancelled','refunded') THEN
    DELETE FROM public.checkout_reservations WHERE order_id=p_id;
    UPDATE public.checkout_orders SET reserved=false WHERE id=p_id;
    IF p_status='refunded' AND v_order.sale_id IS NOT NULL THEN
      UPDATE public.ventas SET status='refunded' WHERE id=v_order.sale_id;
    END IF;
  END IF;
  UPDATE public.checkout_orders SET status=p_status,provider_updated_at=p_updated_at,
    checked_at=now(),webhook_verified=webhook_verified OR (p_webhook AND p_status='paid') WHERE id=p_id;
END $$;

CREATE FUNCTION public.checkout_complete_live_pos_sale(
  p_seller_id uuid, p_items jsonb, p_payments jsonb, p_client_id uuid,
  p_discount numeric, p_notes text, p_location_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant constant uuid := '98cb8d7c-202e-4cf0-857f-601abfe6b5ac';
  v_location uuid;
  v_user_location uuid;
  v_role text;
  v_item jsonb;
  v_payment jsonb;
  v_subtotal numeric := 0;
  v_discount numeric;
  v_total numeric;
  v_paid numeric := 0;
  v_sale uuid;
  v_ticket text;
BEGIN
  SELECT role,location_id INTO v_role,v_user_location
    FROM public.user_profiles WHERE id=auth.uid() AND tenant_id=v_tenant AND is_active;
  IF auth.uid() IS NULL OR p_seller_id IS DISTINCT FROM auth.uid() OR
    v_role IS NULL OR v_role NOT IN ('admin','seller') THEN
    RAISE EXCEPTION 'Usuario de ventas no autorizado';
  END IF;

  SELECT coalesce(p_location_id,v_user_location) INTO v_location
    FROM public.checkout_live_installation WHERE tenant_id=v_tenant AND first_enabled_at IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_location IS NULL THEN
    SELECT id INTO v_location FROM public.ubicaciones WHERE tenant_id=v_tenant AND is_active
      ORDER BY created_at,id LIMIT 1;
  END IF;
  IF (v_role='seller' AND v_user_location IS NOT NULL AND v_location IS DISTINCT FROM v_user_location) OR
    NOT EXISTS(SELECT 1 FROM public.ubicaciones
      WHERE id=v_location AND tenant_id=v_tenant AND is_active) THEN
    RAISE EXCEPTION 'Sucursal no autorizada';
  END IF;
  IF p_client_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.clientes WHERE id=p_client_id AND tenant_id=v_tenant
  ) THEN RAISE EXCEPTION 'Cliente no autorizado'; END IF;
  IF p_discount IS NULL OR p_discount NOT BETWEEN 0 AND 100
    OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_payments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Datos de venta invalidos';
  END IF;
  IF jsonb_array_length(p_items)=0 OR jsonb_array_length(p_payments)=0 THEN
    RAISE EXCEPTION 'Faltan articulos o pagos';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId' LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.variantes_producto v JOIN public.productos p ON p.id=v.product_id
      WHERE v.id=(v_item->>'variantId')::uuid AND v.tenant_id=v_tenant
        AND p.tenant_id=v_tenant AND v.is_active AND p.is_active
    ) THEN RAISE EXCEPTION 'Producto no autorizado'; END IF;
    IF (v_item->>'quantity') IS NULL OR (v_item->>'quantity')::integer<=0
      OR (v_item->>'unitPrice') IS NULL OR (v_item->>'unitPrice')::numeric<0
      OR (v_item->>'discountPercent') IS NULL OR
        (v_item->>'discountPercent')::numeric NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Cantidad o precio invalido';
    END IF;
    v_subtotal:=v_subtotal+(v_item->>'quantity')::integer*(v_item->>'unitPrice')::numeric
      *(1-(v_item->>'discountPercent')::numeric/100);
    PERFORM pg_advisory_xact_lock(hashtextextended(
      (v_item->>'variantId') || '/' || v_location::text,0));
  END LOOP;
  v_discount:=v_subtotal*p_discount/100;
  v_total:=round(v_subtotal-v_discount,2);
  IF v_total<=0 THEN RAISE EXCEPTION 'El total debe ser mayor que cero'; END IF;
  FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    IF (v_payment->>'method') IS NULL OR (v_payment->>'method') NOT IN ('cash','card','transfer')
      OR (v_payment->>'amount') IS NULL OR (v_payment->>'amount')::numeric<=0 THEN
      RAISE EXCEPTION 'Pago invalido';
    END IF;
    v_paid:=v_paid+(v_payment->>'amount')::numeric;
  END LOOP;
  IF round(v_paid,2)<>v_total THEN RAISE EXCEPTION 'Los pagos no coinciden con el total'; END IF;

  -- Las bases anteriores pueden usar folios basados en un conteo diario.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text,27));
  v_ticket:=public.generate_ticket_number(v_tenant);
  INSERT INTO public.ventas(tenant_id,ticket_number,client_id,seller_id,location_id,
    subtotal,discount_amount,total,status,notes)
    VALUES(v_tenant,v_ticket,p_client_id,p_seller_id,v_location,
      v_subtotal,v_discount,v_total,'completed',nullif(p_notes,''))
    RETURNING id INTO v_sale;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId' LOOP
    INSERT INTO public.detalle_ventas(tenant_id,sale_id,variant_id,quantity,unit_price,discount_pct,subtotal)
      VALUES(v_tenant,v_sale,(v_item->>'variantId')::uuid,(v_item->>'quantity')::integer,
        (v_item->>'unitPrice')::numeric,(v_item->>'discountPercent')::numeric,
        (v_item->>'quantity')::integer*(v_item->>'unitPrice')::numeric
          *(1-(v_item->>'discountPercent')::numeric/100));
    IF coalesce((SELECT quantity FROM public.existencias WHERE tenant_id=v_tenant
      AND variant_id=(v_item->>'variantId')::uuid AND location_id=v_location),0)
      < (v_item->>'quantity')::integer THEN
      RAISE EXCEPTION 'Existencia insuficiente';
    END IF;
    INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity,reason,user_id)
      VALUES(v_tenant,(v_item->>'variantId')::uuid,v_location,'VENTA',(v_item->>'quantity')::integer,
        'Venta ' || v_ticket,p_seller_id);
  END LOOP;
  FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    INSERT INTO public.pagos_venta(tenant_id,sale_id,method,amount)
      VALUES(v_tenant,v_sale,v_payment->>'method',(v_payment->>'amount')::numeric);
  END LOOP;
  RETURN jsonb_build_object('saleId',v_sale,'ticketNumber',v_ticket);
END $$;
REVOKE ALL ON FUNCTION public.checkout_complete_live_pos_sale(uuid,jsonb,jsonb,uuid,numeric,text,uuid)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.checkout_complete_live_pos_sale(uuid,jsonb,jsonb,uuid,numeric,text,uuid)
  TO authenticated;

-- Requiere el POS que registra la venta y el descuento de inventario juntos.
CREATE FUNCTION public.checkout_live_pos_active(p_tenant uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS(SELECT 1 FROM public.checkout_live_installation
    WHERE tenant_id=p_tenant AND first_enabled_at IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.checkout_live_pos_active(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_live_pos_active(uuid) TO anon,authenticated,service_role;

CREATE FUNCTION public.checkout_guard_live_pos_insert() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon','authenticated') AND public.checkout_live_pos_active(NEW.tenant_id) THEN
    RAISE EXCEPTION 'Actualiza el sistema antes de registrar la venta';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER checkout_live_pos_insert BEFORE INSERT ON public.ventas
FOR EACH ROW EXECUTE FUNCTION public.checkout_guard_live_pos_insert();
REVOKE ALL ON FUNCTION public.checkout_guard_live_pos_insert() FROM PUBLIC,anon,authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
