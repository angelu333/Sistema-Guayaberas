-- Solo lectura. Ejecutar COMPLETO en la base ACTUAL de Betel.
-- Una consulta devuelve las seis secciones juntas.
-- En Results usar Export para descargar y compartir el resultado completo.
SELECT '01_empresas' AS revision, coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS detalle
FROM (
  SELECT id,name,slug,is_active FROM public.tenants ORDER BY created_at
) t
UNION ALL
SELECT '02_columnas', coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
FROM (
  SELECT table_name,column_name,data_type,is_nullable
  FROM information_schema.columns
  WHERE table_schema='public' AND table_name IN (
    'tenants','tenant_settings','user_profiles','ubicaciones','productos',
    'variantes_producto','existencias','ventas','detalle_ventas','pagos_venta','movimientos_inventario'
  )
  ORDER BY table_name,ordinal_position
) t
UNION ALL
SELECT '03_permisos', coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
FROM (
  SELECT tablename,policyname,cmd,roles,qual,with_check FROM pg_policies
  WHERE schemaname='public' AND tablename IN ('user_profiles','tenants','tenant_settings','existencias')
  ORDER BY tablename,policyname
) t
UNION ALL
SELECT '04_funciones', coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
FROM (
  SELECT proname,pg_get_functiondef(oid) AS definition FROM pg_proc
  WHERE pronamespace='public'::regnamespace
    AND proname IN ('update_stock_on_movement','initialize_tenant_defaults')
  ORDER BY proname
) t
UNION ALL
SELECT '05_triggers', coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
FROM (
  SELECT event_object_table,trigger_name,action_statement FROM information_schema.triggers
  WHERE trigger_schema='public' AND event_object_table IN ('tenants','user_profiles','movimientos_inventario')
  ORDER BY event_object_table,trigger_name
) t
UNION ALL
SELECT '06_instalacion', jsonb_build_object(
  'checkout_instalado', to_regclass('public.checkout_orders') IS NOT NULL,
  'tienda_ficticia_existe', EXISTS(
    SELECT 1 FROM public.tenants WHERE id='11111111-1111-4111-8111-11111111be7e'
      OR slug='betel-pruebas'
  ),
  'betel_esperado_encontrado', EXISTS(
    SELECT 1 FROM public.tenants WHERE id='98cb8d7c-202e-4cf0-857f-601abfe6b5ac'
      AND slug='guayaberas-betel'
  )
)
ORDER BY revision;
