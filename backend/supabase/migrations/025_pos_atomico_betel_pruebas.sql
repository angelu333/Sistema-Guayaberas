-- Ejecutar despues del instalador de Betel Pruebas.
BEGIN;
ALTER TABLE public.checkout_test_installation
  ADD COLUMN pos_atomic_ready boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.checkout_complete_test_pos_sale(
  p_seller_id uuid, p_items jsonb, p_payments jsonb, p_client_id uuid,
  p_discount numeric, p_notes text, p_location_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_tenant constant uuid := '11111111-1111-4111-8111-11111111be7e';
  v_location uuid;
  v_item jsonb;
  v_payment jsonb;
  v_subtotal numeric := 0;
  v_discount numeric;
  v_total numeric;
  v_paid numeric := 0;
  v_sale uuid;
  v_ticket text;
BEGIN
  IF auth.uid() IS NULL OR p_seller_id IS DISTINCT FROM auth.uid() OR NOT EXISTS (
    SELECT 1 FROM public.user_profiles WHERE id=auth.uid()
      AND tenant_id=v_tenant AND role='admin' AND is_active
  ) THEN RAISE EXCEPTION 'Administrador de pruebas no autorizado'; END IF;

  SELECT coalesce(p_location_id,location_id) INTO STRICT v_location
    FROM public.checkout_test_installation WHERE tenant_id=v_tenant;
  IF NOT EXISTS(SELECT 1 FROM public.ubicaciones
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
REVOKE ALL ON FUNCTION public.checkout_complete_test_pos_sale(uuid,jsonb,jsonb,uuid,numeric,text,uuid)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.checkout_complete_test_pos_sale(uuid,jsonb,jsonb,uuid,numeric,text,uuid)
  TO authenticated;
UPDATE public.checkout_test_installation SET pos_atomic_ready=true
WHERE tenant_id='11111111-1111-4111-8111-11111111be7e';
NOTIFY pgrst,'reload schema';
COMMIT;
