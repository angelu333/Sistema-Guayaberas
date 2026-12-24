-- ============================================================
-- Migración 037: Bloque 1 — Blindaje RLS, exclusión de buyer y alta atómica
-- Cierra políticas abiertas residuales de 024, elimina políticas FOR ALL
-- que anulaban el RBAC de 015, excluye al rol 'buyer' de tablas internas
-- y agrega register_tenant_atomic para evitar altas parciales.
-- ============================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Helper reutilizable: valida que el usuario autenticado esté activo
--    y tenga un rol operativo interno (excluye 'buyer' y usuarios inactivos).
CREATE OR REPLACE FUNCTION public.is_internal_user()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND is_active = true
      AND role IN ('admin', 'seller', 'production')
  );
$$;

REVOKE ALL ON FUNCTION public.is_internal_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_internal_user() TO authenticated, service_role;

-- 2. Cerrar políticas abiertas residuales introducidas por 024 en tenants y tenant_settings
DROP POLICY IF EXISTS "checkout_settings_read" ON public.tenant_settings;
DROP POLICY IF EXISTS "checkout_settings_create" ON public.tenant_settings;
DROP POLICY IF EXISTS "checkout_tenant_create" ON public.tenants;

DROP POLICY IF EXISTS "tenant_settings_select_own" ON public.tenant_settings;
CREATE POLICY "tenant_settings_select_own" ON public.tenant_settings
  FOR SELECT USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "tenant_settings_update_admin" ON public.tenant_settings;
CREATE POLICY "tenant_settings_update_admin" ON public.tenant_settings
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

-- 3. Eliminar políticas FOR ALL heredadas (008, 009, 010) que anulaban el RBAC de 015
--    y aplicar políticas estrictas por rol operativo.
DROP POLICY IF EXISTS "etapas_all_admin" ON public.etapas_produccion;
DROP POLICY IF EXISTS "etapas_select_own" ON public.etapas_produccion;
DROP POLICY IF EXISTS "etapas_manage_prod" ON public.etapas_produccion;
CREATE POLICY "etapas_manage_prod" ON public.etapas_produccion
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

DROP POLICY IF EXISTS "ordenes_all_own" ON public.ordenes_produccion;
DROP POLICY IF EXISTS "ordenes_select_own" ON public.ordenes_produccion;
DROP POLICY IF EXISTS "ordenes_manage_prod" ON public.ordenes_produccion;
CREATE POLICY "ordenes_manage_prod" ON public.ordenes_produccion
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

DROP POLICY IF EXISTS "insumos_all_own" ON public.insumos;
DROP POLICY IF EXISTS "insumos_select_own" ON public.insumos;
DROP POLICY IF EXISTS "insumos_manage_prod" ON public.insumos;
CREATE POLICY "insumos_manage_prod" ON public.insumos
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

DROP POLICY IF EXISTS "recetas_all_own" ON public.recetas_produccion;
DROP POLICY IF EXISTS "recetas_select_own" ON public.recetas_produccion;
DROP POLICY IF EXISTS "recetas_manage_prod" ON public.recetas_produccion;
CREATE POLICY "recetas_manage_prod" ON public.recetas_produccion
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

DROP POLICY IF EXISTS "proveedores_all_own" ON public.proveedores;
DROP POLICY IF EXISTS "proveedores_select_own" ON public.proveedores;
DROP POLICY IF EXISTS "proveedores_manage_prod" ON public.proveedores;
CREATE POLICY "proveedores_manage_prod" ON public.proveedores
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

DROP POLICY IF EXISTS "compras_all_own" ON public.compras;
DROP POLICY IF EXISTS "compras_select_own" ON public.compras;
DROP POLICY IF EXISTS "compras_manage_admin" ON public.compras;
CREATE POLICY "compras_manage_admin" ON public.compras
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "detalle_compras_all_own" ON public.detalle_compras;
DROP POLICY IF EXISTS "detalle_compras_manage_admin" ON public.detalle_compras;
CREATE POLICY "detalle_compras_manage_admin" ON public.detalle_compras
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

-- 4. Excluir rol 'buyer' y usuarios inactivos en tablas operativas internas
DROP POLICY IF EXISTS "clientes_select_own" ON public.clientes;
DROP POLICY IF EXISTS "clientes_insert_own" ON public.clientes;
DROP POLICY IF EXISTS "clientes_update_own" ON public.clientes;
DROP POLICY IF EXISTS "clientes_internal_own" ON public.clientes;
CREATE POLICY "clientes_internal_own" ON public.clientes
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "ventas_select_own" ON public.ventas;
DROP POLICY IF EXISTS "ventas_insert_own" ON public.ventas;
DROP POLICY IF EXISTS "ventas_update_own" ON public.ventas;
DROP POLICY IF EXISTS "ventas_internal_own" ON public.ventas;
CREATE POLICY "ventas_internal_own" ON public.ventas
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "detalle_ventas_select_own" ON public.detalle_ventas;
DROP POLICY IF EXISTS "detalle_ventas_insert_own" ON public.detalle_ventas;
DROP POLICY IF EXISTS "detalle_ventas_internal_own" ON public.detalle_ventas;
CREATE POLICY "detalle_ventas_internal_own" ON public.detalle_ventas
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "pagos_venta_select_own" ON public.pagos_venta;
DROP POLICY IF EXISTS "pagos_venta_insert_own" ON public.pagos_venta;
DROP POLICY IF EXISTS "pagos_venta_internal_own" ON public.pagos_venta;
CREATE POLICY "pagos_venta_internal_own" ON public.pagos_venta
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "auditoria_select_own" ON public.auditoria;
DROP POLICY IF EXISTS "auditoria_insert_own" ON public.auditoria;
DROP POLICY IF EXISTS "auditoria_internal_own" ON public.auditoria;
CREATE POLICY "auditoria_internal_own" ON public.auditoria
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "Tenant isolation policy for ubicaciones" ON public.ubicaciones;
DROP POLICY IF EXISTS "ubicaciones_internal_own" ON public.ubicaciones;
CREATE POLICY "ubicaciones_internal_own" ON public.ubicaciones
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "Tenant isolation policy for existencias" ON public.existencias;
DROP POLICY IF EXISTS "existencias_internal_own" ON public.existencias;
CREATE POLICY "existencias_internal_own" ON public.existencias
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "Tenant isolation policy for movimientos_inventario" ON public.movimientos_inventario;
DROP POLICY IF EXISTS "movimientos_internal_own" ON public.movimientos_inventario;
CREATE POLICY "movimientos_internal_own" ON public.movimientos_inventario
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "transferencias_tenant_isolation" ON public.transferencias;
DROP POLICY IF EXISTS "transferencias_internal_own" ON public.transferencias;
CREATE POLICY "transferencias_internal_own" ON public.transferencias
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "detalle_transferencias_tenant_isolation" ON public.detalle_transferencias;
DROP POLICY IF EXISTS "detalle_transferencias_internal_own" ON public.detalle_transferencias;
CREATE POLICY "detalle_transferencias_internal_own" ON public.detalle_transferencias
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "cotizaciones_tenant_isolation" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_internal_own" ON public.cotizaciones;
CREATE POLICY "cotizaciones_internal_own" ON public.cotizaciones
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

DROP POLICY IF EXISTS "detalle_cotizaciones_tenant_isolation" ON public.detalle_cotizaciones;
DROP POLICY IF EXISTS "detalle_cotizaciones_internal_own" ON public.detalle_cotizaciones;
CREATE POLICY "detalle_cotizaciones_internal_own" ON public.detalle_cotizaciones
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

-- 5. Función atómica para alta de empresa desde /api/auth/register (solo service_role)
--    Crea tenant + tenant_settings + tenant_plans + user_profiles en una sola transacción.
CREATE OR REPLACE FUNCTION public.register_tenant_atomic(
  p_user_id uuid,
  p_company_name text,
  p_slug text,
  p_full_name text,
  p_email text,
  p_phone text DEFAULT NULL,
  p_rfc text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  INSERT INTO public.tenants (name, slug, phone, rfc, email, is_active)
  VALUES (p_company_name, p_slug, p_phone, p_rfc, lower(p_email), true)
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.tenant_settings (
    tenant_id, currency, timezone, low_stock_threshold, allow_negative_stock
  )
  VALUES (v_tenant_id, 'MXN', 'America/Merida', 5, false);

  INSERT INTO public.tenant_plans (
    tenant_id, plan_type, status, trial_ends_at
  )
  VALUES (v_tenant_id, 'trial', 'active', now() + interval '30 days');

  INSERT INTO public.user_profiles (
    id, tenant_id, full_name, role, is_active
  )
  VALUES (p_user_id, v_tenant_id, p_full_name, 'admin', true);

  RETURN v_tenant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_tenant_atomic(uuid, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_tenant_atomic(uuid, text, text, text, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
