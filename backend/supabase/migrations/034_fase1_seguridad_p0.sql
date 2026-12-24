-- ============================================================
-- Migración 034: Fase 1 Contención P0 (Seguridad RLS y Altas)
-- Aplica a ambos despliegues (Guayaberas Dzib y Betel / Avaris).
-- ============================================================
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Cerrar lectura anónima masiva de cotizaciones y detalles (P0)
DROP POLICY IF EXISTS "cotizaciones_public" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_select_public" ON public.cotizaciones;
DROP POLICY IF EXISTS "cotizaciones_public_link_read" ON public.cotizaciones;
DROP POLICY IF EXISTS "detalle_cotizaciones_public" ON public.detalle_cotizaciones;
DROP POLICY IF EXISTS "detalle_cotizaciones_select_public" ON public.detalle_cotizaciones;
DROP POLICY IF EXISTS "detalle_cotizaciones_public_link_read" ON public.detalle_cotizaciones;

-- Lectura puntual de una cotización pública únicamente por su UUID exacto.
CREATE OR REPLACE FUNCTION public.get_public_quote(p_quote_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'tenant_id', c.tenant_id,
    'quote_number', c.quote_number,
    'client_id', c.client_id,
    'client_name', c.client_name,
    'client_phone', c.client_phone,
    'status', c.status,
    'total_pieces', c.total_pieces,
    'subtotal', c.subtotal,
    'discount_amount', c.discount_amount,
    'total_amount', c.total_amount,
    'valid_days', c.valid_days,
    'notes', c.notes,
    'created_at', c.created_at,
    'tenants', jsonb_build_object(
      'name', t.name,
      'phone', t.phone,
      'email', t.email,
      'address', t.address,
      'rfc', t.rfc,
      'logo_url', t.logo_url
    ),
    'detalle_cotizaciones', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'variant_id', d.variant_id,
          'quantity', d.quantity,
          'unit_price', d.unit_price,
          'discount_percent', d.discount_percent,
          'final_unit_price', d.final_unit_price,
          'subtotal', d.subtotal,
          'variantes_producto', jsonb_build_object(
            'sku', v.sku,
            'productos', jsonb_build_object('name', p.name),
            'colores', CASE WHEN col.id IS NOT NULL THEN jsonb_build_object('name', col.name) ELSE NULL END,
            'tallas', CASE WHEN tal.id IS NOT NULL THEN jsonb_build_object('name', tal.name) ELSE NULL END,
            'tipos_manga', CASE WHEN tm.id IS NOT NULL THEN jsonb_build_object('name', tm.name) ELSE NULL END
          )
        )
        ORDER BY d.id
      )
      FROM public.detalle_cotizaciones d
      LEFT JOIN public.variantes_producto v ON v.id = d.variant_id
      LEFT JOIN public.productos p ON p.id = v.product_id
      LEFT JOIN public.colores col ON col.id = v.color_id
      LEFT JOIN public.tallas tal ON tal.id = v.size_id
      LEFT JOIN public.tipos_manga tm ON tm.id = v.sleeve_type_id
      WHERE d.quote_id = c.id
    ), '[]'::jsonb)
  )
  FROM public.cotizaciones c
  JOIN public.tenants t ON t.id = c.tenant_id
  WHERE c.id = p_quote_id
    AND t.is_active = true;
$$;

REVOKE ALL ON FUNCTION public.get_public_quote(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_quote(uuid) TO anon, authenticated, service_role;

-- 2. Eliminar políticas abiertas heredadas de 007 y schema_completo (P0)
--    El alta pública de empresas ahora se realiza vía /api/auth/register (service_role).
DROP POLICY IF EXISTS "tenants_all" ON public.tenants;
DROP POLICY IF EXISTS "tenants_insert_public" ON public.tenants;
DROP POLICY IF EXISTS "tenant_select_own" ON public.tenants;
CREATE POLICY "tenant_select_own" ON public.tenants
  FOR SELECT USING (
    id = public.get_current_tenant_id() OR (auth.uid() IS NULL AND is_active = true)
  );
DROP POLICY IF EXISTS "tenant_update_own_admin" ON public.tenants;
CREATE POLICY "tenant_update_own_admin" ON public.tenants
  FOR UPDATE USING (
    id = public.get_current_tenant_id()
    AND public.get_current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "tenant_plans_all" ON public.tenant_plans;
DROP POLICY IF EXISTS "tenant_plans_insert_public" ON public.tenant_plans;
DROP POLICY IF EXISTS "tenant_plans_select_own" ON public.tenant_plans;
CREATE POLICY "tenant_plans_select_own" ON public.tenant_plans
  FOR SELECT USING (tenant_id = public.get_current_tenant_id());

DROP POLICY IF EXISTS "tenant_settings_all" ON public.tenant_settings;
DROP POLICY IF EXISTS "tenant_settings_insert_public" ON public.tenant_settings;
DROP POLICY IF EXISTS "tenant_settings_select_own" ON public.tenant_settings;
CREATE POLICY "tenant_settings_select_own" ON public.tenant_settings
  FOR SELECT USING (tenant_id = public.get_current_tenant_id());
DROP POLICY IF EXISTS "tenant_settings_update_admin" ON public.tenant_settings;
CREATE POLICY "tenant_settings_update_admin" ON public.tenant_settings
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.get_current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS "user_profiles_insert_own" ON public.user_profiles;
DROP POLICY IF EXISTS "user_profiles_insert_admin_same_tenant" ON public.user_profiles;
CREATE POLICY "user_profiles_insert_admin_same_tenant" ON public.user_profiles
  FOR INSERT WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.get_current_user_role() = 'admin'
  );

NOTIFY pgrst, 'reload schema';
COMMIT;
