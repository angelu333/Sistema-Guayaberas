-- ============================================================
-- Migración 035: Fase 2 Integridad P1 (POS, Reservas y Traspasos)
-- Compatible tanto con Guayaberas Dzib como con Betel / Avaris.
-- ============================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. POS atómico universal para cualquier tenant activo (incluido Guayaberas Dzib)
CREATE OR REPLACE FUNCTION public.complete_pos_sale(
  p_seller_id uuid,
  p_items jsonb,
  p_payments jsonb,
  p_client_id uuid DEFAULT NULL,
  p_discount numeric DEFAULT 0,
  p_notes text DEFAULT '',
  p_location_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_location uuid;
  v_user_location uuid;
  v_role text;
  v_allow_negative boolean := false;
  v_has_reservations boolean := to_regclass('public.checkout_reservations') IS NOT NULL;
  v_item jsonb;
  v_payment jsonb;
  v_subtotal numeric := 0;
  v_discount numeric;
  v_total numeric;
  v_paid numeric := 0;
  v_stock integer := 0;
  v_reserved integer := 0;
  v_sale uuid;
  v_ticket text;
BEGIN
  SELECT tenant_id, role, location_id
    INTO v_tenant, v_role, v_user_location
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL
     OR p_seller_id IS DISTINCT FROM auth.uid()
     OR v_tenant IS NULL
     OR v_role IS NULL
     OR v_role NOT IN ('admin', 'seller') THEN
    RAISE EXCEPTION 'Usuario de ventas no autorizado';
  END IF;

  v_location := coalesce(p_location_id, v_user_location);
  IF v_location IS NULL THEN
    SELECT id INTO v_location
      FROM public.ubicaciones
     WHERE tenant_id = v_tenant AND is_active
     ORDER BY created_at, id
     LIMIT 1;
  END IF;

  IF (v_role = 'seller' AND v_user_location IS NOT NULL AND v_location IS DISTINCT FROM v_user_location)
     OR NOT EXISTS (
       SELECT 1 FROM public.ubicaciones
        WHERE id = v_location AND tenant_id = v_tenant AND is_active
     ) THEN
    RAISE EXCEPTION 'Sucursal no autorizada';
  END IF;

  IF p_client_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.clientes WHERE id = p_client_id AND tenant_id = v_tenant
  ) THEN
    RAISE EXCEPTION 'Cliente no autorizado';
  END IF;

  IF p_discount IS NULL OR p_discount NOT BETWEEN 0 AND 100
     OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_payments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Datos de venta invalidos';
  END IF;

  IF jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_payments) = 0 THEN
    RAISE EXCEPTION 'Faltan articulos o pagos';
  END IF;

  SELECT coalesce(allow_negative_stock, false) INTO v_allow_negative
    FROM public.tenant_settings
   WHERE tenant_id = v_tenant;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM public.variantes_producto v
        JOIN public.productos p ON p.id = v.product_id
       WHERE v.id = (v_item->>'variantId')::uuid
         AND v.tenant_id = v_tenant
         AND p.tenant_id = v_tenant
         AND v.is_active
         AND p.is_active
    ) THEN
      RAISE EXCEPTION 'Producto no autorizado';
    END IF;

    IF (v_item->>'quantity') IS NULL OR (v_item->>'quantity')::integer <= 0
       OR (v_item->>'unitPrice') IS NULL OR (v_item->>'unitPrice')::numeric < 0
       OR (v_item->>'discountPercent') IS NULL
       OR (v_item->>'discountPercent')::numeric NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Cantidad o precio invalido';
    END IF;

    v_subtotal := v_subtotal
      + (v_item->>'quantity')::integer
      * (v_item->>'unitPrice')::numeric
      * (1 - (v_item->>'discountPercent')::numeric / 100);

    PERFORM pg_advisory_xact_lock(
      hashtextextended((v_item->>'variantId') || '/' || v_location::text, 0)
    );
  END LOOP;

  v_discount := v_subtotal * p_discount / 100;
  v_total := round(v_subtotal - v_discount, 2);
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'El total debe ser mayor que cero';
  END IF;

  FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    IF (v_payment->>'method') IS NULL
       OR (v_payment->>'method') NOT IN ('cash', 'card', 'transfer')
       OR (v_payment->>'amount') IS NULL
       OR (v_payment->>'amount')::numeric <= 0 THEN
      RAISE EXCEPTION 'Pago invalido';
    END IF;
    v_paid := v_paid + (v_payment->>'amount')::numeric;
  END LOOP;

  IF round(v_paid, 2) <> v_total THEN
    RAISE EXCEPTION 'Los pagos no coinciden con el total';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text, 27));
  v_ticket := public.generate_ticket_number(v_tenant);

  INSERT INTO public.ventas (
    tenant_id, ticket_number, client_id, seller_id, location_id,
    subtotal, discount_amount, total, status, notes
  )
  VALUES (
    v_tenant, v_ticket, p_client_id, p_seller_id, v_location,
    v_subtotal, v_discount, v_total, 'completed', nullif(p_notes, '')
  )
  RETURNING id INTO v_sale;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    IF NOT coalesce(v_allow_negative, false) THEN
      SELECT coalesce(quantity, 0) INTO v_stock
        FROM public.existencias
       WHERE tenant_id = v_tenant
         AND variant_id = (v_item->>'variantId')::uuid
         AND location_id = v_location;

      v_reserved := 0;
      IF v_has_reservations THEN
        EXECUTE 'SELECT coalesce(sum(quantity), 0)::integer FROM public.checkout_reservations WHERE variant_id = $1 AND location_id = $2'
           INTO v_reserved
          USING (v_item->>'variantId')::uuid, v_location;
      END IF;

      IF coalesce(v_stock, 0) - coalesce(v_reserved, 0) < (v_item->>'quantity')::integer THEN
        RAISE EXCEPTION 'Existencia insuficiente';
      END IF;
    END IF;

    INSERT INTO public.detalle_ventas (
      tenant_id, sale_id, variant_id, quantity, unit_price, discount_pct, subtotal
    )
    VALUES (
      v_tenant,
      v_sale,
      (v_item->>'variantId')::uuid,
      (v_item->>'quantity')::integer,
      (v_item->>'unitPrice')::numeric,
      (v_item->>'discountPercent')::numeric,
      round(
        (v_item->>'quantity')::integer
        * (v_item->>'unitPrice')::numeric
        * (1 - (v_item->>'discountPercent')::numeric / 100),
        2
      )
    );

    INSERT INTO public.movimientos_inventario (
      tenant_id, variant_id, location_id, type, quantity, reason, user_id
    )
    VALUES (
      v_tenant,
      (v_item->>'variantId')::uuid,
      v_location,
      'VENTA',
      (v_item->>'quantity')::integer,
      'Venta ' || v_ticket,
      p_seller_id
    );
  END LOOP;

  FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    INSERT INTO public.pagos_venta (tenant_id, sale_id, method, amount)
    VALUES (v_tenant, v_sale, v_payment->>'method', (v_payment->>'amount')::numeric);
  END LOOP;

  RETURN jsonb_build_object('saleId', v_sale, 'ticketNumber', v_ticket);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_pos_sale(uuid, jsonb, jsonb, uuid, numeric, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_pos_sale(uuid, jsonb, jsonb, uuid, numeric, text, uuid)
  TO authenticated;

-- 2. Actualizar checkout_complete_live_pos_sale (solo en bases con checkout Betel/Avaris)
--    para restar unidades apartadas en checkout_reservations.
DO $$
BEGIN
  IF to_regclass('public.checkout_reservations') IS NOT NULL
     AND to_regclass('public.checkout_live_installation') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.checkout_complete_live_pos_sale(
        p_seller_id uuid, p_items jsonb, p_payments jsonb, p_client_id uuid,
        p_discount numeric, p_notes text, p_location_id uuid
      ) RETURNS jsonb
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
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
        v_stock integer := 0;
        v_reserved integer := 0;
        v_sale uuid;
        v_ticket text;
      BEGIN
        SELECT tenant_id, role, location_id INTO v_tenant, v_role, v_user_location
          FROM public.user_profiles WHERE id = auth.uid() AND is_active;
        IF auth.uid() IS NULL OR p_seller_id IS DISTINCT FROM auth.uid() OR
          v_role IS NULL OR v_role NOT IN ('admin', 'seller') THEN
          RAISE EXCEPTION 'Usuario de ventas no autorizado';
        END IF;

        SELECT coalesce(p_location_id, v_user_location) INTO v_location
          FROM public.checkout_live_installation WHERE tenant_id = v_tenant AND first_enabled_at IS NOT NULL;
        IF NOT FOUND THEN RETURN NULL; END IF;
        IF v_location IS NULL THEN
          SELECT id INTO v_location FROM public.ubicaciones WHERE tenant_id = v_tenant AND is_active
            ORDER BY created_at, id LIMIT 1;
        END IF;
        IF (v_role = 'seller' AND v_user_location IS NOT NULL AND v_location IS DISTINCT FROM v_user_location) OR
          NOT EXISTS(SELECT 1 FROM public.ubicaciones
            WHERE id = v_location AND tenant_id = v_tenant AND is_active) THEN
          RAISE EXCEPTION 'Sucursal no autorizada';
        END IF;
        IF p_client_id IS NOT NULL AND NOT EXISTS(
          SELECT 1 FROM public.clientes WHERE id = p_client_id AND tenant_id = v_tenant
        ) THEN RAISE EXCEPTION 'Cliente no autorizado'; END IF;
        IF p_discount IS NULL OR p_discount NOT BETWEEN 0 AND 100
          OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
          OR jsonb_typeof(p_payments) IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'Datos de venta invalidos';
        END IF;
        IF jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_payments) = 0 THEN
          RAISE EXCEPTION 'Faltan articulos o pagos';
        END IF;

        FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId' LOOP
          IF NOT EXISTS (
            SELECT 1 FROM public.variantes_producto v JOIN public.productos p ON p.id = v.product_id
            WHERE v.id = (v_item->>'variantId')::uuid AND v.tenant_id = v_tenant
              AND p.tenant_id = v_tenant AND v.is_active AND p.is_active
          ) THEN RAISE EXCEPTION 'Producto no autorizado'; END IF;
          IF (v_item->>'quantity') IS NULL OR (v_item->>'quantity')::integer <= 0
            OR (v_item->>'unitPrice') IS NULL OR (v_item->>'unitPrice')::numeric < 0
            OR (v_item->>'discountPercent') IS NULL OR
              (v_item->>'discountPercent')::numeric NOT BETWEEN 0 AND 100 THEN
            RAISE EXCEPTION 'Cantidad o precio invalido';
          END IF;
          v_subtotal := v_subtotal + (v_item->>'quantity')::integer * (v_item->>'unitPrice')::numeric
            * (1 - (v_item->>'discountPercent')::numeric / 100);
          PERFORM pg_advisory_xact_lock(hashtextextended(
            (v_item->>'variantId') || '/' || v_location::text, 0));
        END LOOP;
        v_discount := v_subtotal * p_discount / 100;
        v_total := round(v_subtotal - v_discount, 2);
        IF v_total <= 0 THEN RAISE EXCEPTION 'El total debe ser mayor que cero'; END IF;
        FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
          IF (v_payment->>'method') IS NULL OR (v_payment->>'method') NOT IN ('cash', 'card', 'transfer')
            OR (v_payment->>'amount') IS NULL OR (v_payment->>'amount')::numeric <= 0 THEN
            RAISE EXCEPTION 'Pago invalido';
          END IF;
          v_paid := v_paid + (v_payment->>'amount')::numeric;
        END LOOP;
        IF round(v_paid, 2) <> v_total THEN RAISE EXCEPTION 'Los pagos no coinciden con el total'; END IF;

        PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text, 27));
        v_ticket := public.generate_ticket_number(v_tenant);
        INSERT INTO public.ventas(tenant_id, ticket_number, client_id, seller_id, location_id,
          subtotal, discount_amount, total, status, notes)
          VALUES(v_tenant, v_ticket, p_client_id, p_seller_id, v_location,
            v_subtotal, v_discount, v_total, 'completed', nullif(p_notes, ''))
          RETURNING id INTO v_sale;
        FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId' LOOP
          SELECT coalesce(quantity, 0) INTO v_stock
            FROM public.existencias
           WHERE tenant_id = v_tenant
             AND variant_id = (v_item->>'variantId')::uuid
             AND location_id = v_location;
          SELECT coalesce(sum(quantity), 0)::integer INTO v_reserved
            FROM public.checkout_reservations
           WHERE variant_id = (v_item->>'variantId')::uuid
             AND location_id = v_location;
          IF coalesce(v_stock, 0) - coalesce(v_reserved, 0) < (v_item->>'quantity')::integer THEN
            RAISE EXCEPTION 'Existencia insuficiente';
          END IF;
          INSERT INTO public.detalle_ventas(tenant_id, sale_id, variant_id, quantity, unit_price, discount_pct, subtotal)
            VALUES(v_tenant, v_sale, (v_item->>'variantId')::uuid, (v_item->>'quantity')::integer,
              (v_item->>'unitPrice')::numeric, (v_item->>'discountPercent')::numeric,
              (v_item->>'quantity')::integer * (v_item->>'unitPrice')::numeric
                * (1 - (v_item->>'discountPercent')::numeric / 100));
          INSERT INTO public.movimientos_inventario(tenant_id, variant_id, location_id, type, quantity, reason, user_id)
            VALUES(v_tenant, (v_item->>'variantId')::uuid, v_location, 'VENTA', (v_item->>'quantity')::integer,
              'Venta ' || v_ticket, p_seller_id);
        END LOOP;
        FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
          INSERT INTO public.pagos_venta(tenant_id, sale_id, method, amount)
            VALUES(v_tenant, v_sale, v_payment->>'method', (v_payment->>'amount')::numeric);
        END LOOP;
        RETURN jsonb_build_object('saleId', v_sale, 'ticketNumber', v_ticket);
      END $body$;
    $fn$;
  END IF;
END $$;

-- 3. Traspaso atómico entre sucursales
CREATE OR REPLACE FUNCTION public.create_atomic_transfer(
  p_user_id uuid,
  p_origen_location_id uuid,
  p_destino_location_id uuid,
  p_items jsonb,
  p_notes text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_has_reservations boolean := to_regclass('public.checkout_reservations') IS NOT NULL;
  v_item jsonb;
  v_stock integer := 0;
  v_reserved integer := 0;
  v_folio text;
  v_transfer_id uuid;
BEGIN
  SELECT tenant_id, role INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL
     OR p_user_id IS DISTINCT FROM auth.uid()
     OR v_tenant IS NULL
     OR v_role IS NULL
     OR v_role = 'buyer' THEN
    RAISE EXCEPTION 'Usuario no autorizado para traspasos';
  END IF;

  IF p_origen_location_id IS NULL
     OR p_destino_location_id IS NULL
     OR p_origen_location_id = p_destino_location_id THEN
    RAISE EXCEPTION 'Las sucursales de origen y destino deben ser distintas';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.ubicaciones
     WHERE id = p_origen_location_id AND tenant_id = v_tenant AND is_active
  ) OR NOT EXISTS (
    SELECT 1 FROM public.ubicaciones
     WHERE id = p_destino_location_id AND tenant_id = v_tenant AND is_active
  ) THEN
    RAISE EXCEPTION 'Sucursal no autorizada';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El traspaso debe incluir al menos un articulo';
  END IF;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.variantes_producto
       WHERE id = (v_item->>'variantId')::uuid AND tenant_id = v_tenant AND is_active
    ) THEN
      RAISE EXCEPTION 'Variante no autorizada';
    END IF;
    IF (v_item->>'quantity') IS NULL OR (v_item->>'quantity')::integer <= 0 THEN
      RAISE EXCEPTION 'Cantidad invalida en traspaso';
    END IF;

    PERFORM pg_advisory_xact_lock(
      hashtextextended((v_item->>'variantId') || '/' || p_origen_location_id::text, 0)
    );
    PERFORM pg_advisory_xact_lock(
      hashtextextended((v_item->>'variantId') || '/' || p_destino_location_id::text, 0)
    );
  END LOOP;

  v_folio := public.generate_transfer_folio(v_tenant);

  INSERT INTO public.transferencias (
    tenant_id, folio, origen_location_id, destino_location_id,
    status, notes, created_by, completed_at
  )
  VALUES (
    v_tenant, v_folio, p_origen_location_id, p_destino_location_id,
    'completada', nullif(trim(coalesce(p_notes, '')), ''), p_user_id, now()
  )
  RETURNING id INTO v_transfer_id;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    SELECT coalesce(quantity, 0) INTO v_stock
      FROM public.existencias
     WHERE tenant_id = v_tenant
       AND variant_id = (v_item->>'variantId')::uuid
       AND location_id = p_origen_location_id;

    v_reserved := 0;
    IF v_has_reservations THEN
      EXECUTE 'SELECT coalesce(sum(quantity), 0)::integer FROM public.checkout_reservations WHERE variant_id = $1 AND location_id = $2'
         INTO v_reserved
        USING (v_item->>'variantId')::uuid, p_origen_location_id;
    END IF;

    IF coalesce(v_stock, 0) - coalesce(v_reserved, 0) < (v_item->>'quantity')::integer THEN
      RAISE EXCEPTION 'Existencia insuficiente en sucursal de origen';
    END IF;

    INSERT INTO public.detalle_transferencias (
      tenant_id, transferencia_id, variant_id, quantity
    )
    VALUES (
      v_tenant, v_transfer_id, (v_item->>'variantId')::uuid, (v_item->>'quantity')::integer
    );

    INSERT INTO public.movimientos_inventario (
      tenant_id, variant_id, location_id, type, quantity, reason, user_id
    )
    VALUES (
      v_tenant,
      (v_item->>'variantId')::uuid,
      p_origen_location_id,
      'SALIDA',
      (v_item->>'quantity')::integer,
      'Transferencia ' || v_folio || ' hacia destino',
      p_user_id
    );

    INSERT INTO public.movimientos_inventario (
      tenant_id, variant_id, location_id, type, quantity, reason, user_id
    )
    VALUES (
      v_tenant,
      (v_item->>'variantId')::uuid,
      p_destino_location_id,
      'ENTRADA',
      (v_item->>'quantity')::integer,
      'Transferencia ' || v_folio || ' desde origen',
      p_user_id
    );
  END LOOP;

  RETURN jsonb_build_object('transferId', v_transfer_id, 'folio', v_folio);
END;
$$;

REVOKE ALL ON FUNCTION public.create_atomic_transfer(uuid, uuid, uuid, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_atomic_transfer(uuid, uuid, uuid, jsonb, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
