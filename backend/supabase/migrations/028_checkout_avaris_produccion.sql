-- Agrega Avaris a la configuracion existente de cobro en linea.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.tenants
    WHERE id='37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06'::uuid
      AND slug='avaris-moda-atemporal' AND is_active) THEN
    RAISE EXCEPTION 'La tienda oficial de Avaris no se encontro en esta base';
  END IF;
END $$;

ALTER TABLE public.checkout_live_installation
  DROP CONSTRAINT IF EXISTS checkout_live_installation_tenant_id_check;
ALTER TABLE public.checkout_live_installation
  ADD CONSTRAINT checkout_live_installation_tenant_id_check CHECK (tenant_id IN (
    '98cb8d7c-202e-4cf0-857f-601abfe6b5ac'::uuid,
    '37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06'::uuid
  ));

INSERT INTO public.checkout_live_installation(tenant_id)
  VALUES ('37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06'::uuid)
  ON CONFLICT (tenant_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.checkout_reserve_avaris(
  p_id uuid, p_request_hash text, p_items jsonb, p_buyer jsonb, p_expected_total_cents integer
) RETURNS public.checkout_orders LANGUAGE sql SET search_path = '' AS $$
  SELECT public.checkout_reserve_for_store('37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06'::uuid,
    p_id,p_request_hash,p_items,p_buyer,p_expected_total_cents);
$$;
REVOKE ALL ON FUNCTION public.checkout_reserve_avaris(uuid,text,jsonb,jsonb,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_reserve_avaris(uuid,text,jsonb,jsonb,integer) TO service_role;

-- El POS toma la empresa del usuario autenticado y utiliza su propia instalación.
CREATE OR REPLACE FUNCTION public.checkout_complete_live_pos_sale(
  p_seller_id uuid, p_items jsonb, p_payments jsonb, p_client_id uuid,
  p_discount numeric, p_notes text, p_location_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant uuid;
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
  SELECT tenant_id,role,location_id INTO v_tenant,v_role,v_user_location
    FROM public.user_profiles WHERE id=auth.uid() AND is_active;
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

NOTIFY pgrst,'reload schema';
COMMIT;
