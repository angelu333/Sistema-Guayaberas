-- ============================================================
-- Migración 038: Bloque 2 — Integridad atómica de operaciones críticas
-- 1. cancel_sale_atomic: cancela venta (admin) y devuelve inventario atómicamente.
-- 2. convert_quote_to_sale_atomic: bloquea cotización FOR UPDATE y evita doble venta.
-- 3. advance_production_order_atomic: bloquea orden FOR UPDATE y evita doble ingreso de stock.
-- ============================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================
-- 1. Cancelación atómica de venta con devolución de stock
-- ============================================================
CREATE OR REPLACE FUNCTION public.cancel_sale_atomic(
  p_sale_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_sale record;
  v_detail record;
  v_location uuid;
  v_restored integer := 0;
BEGIN
  SELECT tenant_id, role
    INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador activo puede cancelar ventas';
  END IF;

  SELECT id, tenant_id, ticket_number, location_id, total, status
    INTO v_sale
    FROM public.ventas
   WHERE id = p_sale_id
     AND tenant_id = v_tenant
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venta no encontrada';
  END IF;

  IF v_sale.status IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Esta venta ya fue cancelada previamente';
  END IF;

  v_location := v_sale.location_id;
  IF v_location IS NULL THEN
    SELECT id INTO v_location
      FROM public.ubicaciones
     WHERE tenant_id = v_tenant AND is_active
     ORDER BY created_at, id
     LIMIT 1;
  END IF;

  UPDATE public.ventas
     SET status = 'cancelled'
   WHERE id = p_sale_id
     AND tenant_id = v_tenant;

  IF v_location IS NOT NULL THEN
    FOR v_detail IN
      SELECT variant_id, quantity
        FROM public.detalle_ventas
       WHERE sale_id = p_sale_id
         AND tenant_id = v_tenant
       ORDER BY variant_id
    LOOP
      IF coalesce(v_detail.quantity, 0) > 0 THEN
        PERFORM pg_advisory_xact_lock(
          hashtextextended(v_detail.variant_id::text || ':' || v_location::text, 23)
        );

        INSERT INTO public.movimientos_inventario (
          tenant_id, variant_id, location_id, type, quantity, reason, reference_id, user_id
        )
        VALUES (
          v_tenant,
          v_detail.variant_id,
          v_location,
          'DEVOLUCION',
          v_detail.quantity,
          'Devolución por cancelación de venta ' || coalesce(v_sale.ticket_number, p_sale_id::text),
          p_sale_id,
          auth.uid()
        );

        v_restored := v_restored + v_detail.quantity;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.auditoria (
    tenant_id, entity, action, record_id, details, new_data, user_id
  )
  VALUES (
    v_tenant,
    'VENTA',
    'CANCELAR',
    p_sale_id,
    'Cancelación de venta ' || coalesce(v_sale.ticket_number, p_sale_id::text)
      || ' con devolución de ' || v_restored || ' pza(s) al inventario',
    jsonb_build_object(
      'saleId', p_sale_id,
      'ticketNumber', v_sale.ticket_number,
      'restoredPieces', v_restored,
      'locationId', v_location
    ),
    auth.uid()
  );

  RETURN jsonb_build_object(
    'saleId', p_sale_id,
    'ticketNumber', v_sale.ticket_number,
    'restoredPieces', v_restored
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_sale_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sale_atomic(uuid) TO authenticated, service_role;

-- ============================================================
-- 2. Conversión atómica de cotización a venta (anti doble clic)
-- ============================================================
CREATE OR REPLACE FUNCTION public.convert_quote_to_sale_atomic(
  p_quote_id uuid,
  p_location_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_quote record;
  v_items jsonb;
  v_payments jsonb;
  v_sale_res jsonb;
BEGIN
  SELECT tenant_id, role
    INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_role NOT IN ('admin', 'seller') THEN
    RAISE EXCEPTION 'Usuario no autorizado para convertir cotizaciones';
  END IF;

  SELECT id, tenant_id, quote_number, client_id, total_amount, status
    INTO v_quote
    FROM public.cotizaciones
   WHERE id = p_quote_id
     AND tenant_id = v_tenant
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cotización no encontrada';
  END IF;

  IF v_quote.status = 'converted' THEN
    RAISE EXCEPTION 'Esta cotización ya fue convertida a venta previamente';
  END IF;

  IF v_quote.status = 'cancelled' THEN
    RAISE EXCEPTION 'No se puede convertir una cotización cancelada';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'variantId', d.variant_id,
        'quantity', d.quantity,
        'unitPrice', coalesce(d.final_unit_price, d.unit_price),
        'discountPercent', 0
      )
      ORDER BY d.variant_id
    ),
    '[]'::jsonb
  )
    INTO v_items
    FROM public.detalle_cotizaciones d
   WHERE d.quote_id = p_quote_id
     AND d.tenant_id = v_tenant;

  IF jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'La cotización no contiene artículos';
  END IF;

  v_payments := jsonb_build_array(
    jsonb_build_object(
      'method', 'cash',
      'amount', coalesce(v_quote.total_amount, 0)
    )
  );

  v_sale_res := public.complete_pos_sale(
    auth.uid(),
    v_items,
    v_payments,
    v_quote.client_id,
    0,
    'Venta registrada desde Cotización #' || v_quote.quote_number,
    p_location_id
  );

  UPDATE public.cotizaciones
     SET status = 'converted'
   WHERE id = p_quote_id
     AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'quoteId', p_quote_id,
    'saleId', v_sale_res->>'saleId',
    'ticketNumber', v_sale_res->>'ticketNumber'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.convert_quote_to_sale_atomic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_quote_to_sale_atomic(uuid, uuid) TO authenticated, service_role;

-- ============================================================
-- 3. Avance/finalización atómica de orden de producción (anti doble clic)
-- ============================================================
CREATE OR REPLACE FUNCTION public.advance_production_order_atomic(
  p_order_id uuid,
  p_next_stage_id uuid,
  p_completed_quantity integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_order record;
  v_stage record;
  v_final_qty integer;
  v_location uuid;
BEGIN
  SELECT tenant_id, role
    INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_role NOT IN ('admin', 'production') THEN
    RAISE EXCEPTION 'Usuario no autorizado para gestionar producción';
  END IF;

  SELECT id, tenant_id, order_number, variant_id, target_location_id, target_quantity, status
    INTO v_order
    FROM public.ordenes_produccion
   WHERE id = p_order_id
     AND tenant_id = v_tenant
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden de producción no encontrada';
  END IF;

  IF v_order.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Esta orden de producción ya fue finalizada o cancelada';
  END IF;

  SELECT id, is_final
    INTO v_stage
    FROM public.etapas_produccion
   WHERE id = p_next_stage_id
     AND tenant_id = v_tenant;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Etapa de producción no encontrada';
  END IF;

  IF v_stage.is_final THEN
    v_final_qty := coalesce(p_completed_quantity, v_order.target_quantity);
    IF v_final_qty IS NULL OR v_final_qty <= 0 THEN
      RAISE EXCEPTION 'La cantidad terminada debe ser mayor a cero';
    END IF;

    UPDATE public.ordenes_produccion
       SET current_stage_id = p_next_stage_id,
           status = 'completed',
           completed_quantity = v_final_qty,
           completed_at = now()
     WHERE id = p_order_id
       AND tenant_id = v_tenant;

    v_location := v_order.target_location_id;
    IF v_location IS NULL THEN
      SELECT id INTO v_location
        FROM public.ubicaciones
       WHERE tenant_id = v_tenant AND is_active
       ORDER BY created_at, id
       LIMIT 1;
    END IF;

    IF v_location IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_order.variant_id::text || ':' || v_location::text, 23)
      );

      INSERT INTO public.movimientos_inventario (
        tenant_id, variant_id, location_id, type, quantity, reason, reference_id, user_id
      )
      VALUES (
        v_tenant,
        v_order.variant_id,
        v_location,
        'ENTRADA',
        v_final_qty,
        'Entrada por producción terminada ' || v_order.order_number,
        p_order_id,
        auth.uid()
      );

      INSERT INTO public.auditoria (
        tenant_id, entity, action, record_id, details, new_data, user_id
      )
      VALUES (
        v_tenant,
        'INVENTARIO',
        'CREAR',
        p_order_id,
        'Entrada de inventario por producción terminada (+' || v_final_qty || ' pzas · Orden ' || v_order.order_number || ')',
        jsonb_build_object(
          'orderId', p_order_id,
          'orderNumber', v_order.order_number,
          'quantity', v_final_qty,
          'variantId', v_order.variant_id,
          'locationId', v_location
        ),
        auth.uid()
      );
    END IF;

    RETURN jsonb_build_object(
      'orderId', p_order_id,
      'status', 'completed',
      'completedQuantity', v_final_qty,
      'locationId', v_location
    );
  END IF;

  UPDATE public.ordenes_produccion
     SET current_stage_id = p_next_stage_id
   WHERE id = p_order_id
     AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'orderId', p_order_id,
    'status', v_order.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.advance_production_order_atomic(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_production_order_atomic(uuid, uuid, integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
