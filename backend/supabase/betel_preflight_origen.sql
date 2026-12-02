-- Ejecutar SOLO en el ORIGEN rlelirltxjlawwacxaim.
-- Diagnóstico de Betel, sin exportar contenidos ni credenciales.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH tienda AS (SELECT '98cb8d7c-202e-4cf0-857f-601abfe6b5ac'::uuid AS id),
conteos AS (
SELECT 'auditoria' AS tabla, count(*) AS registros FROM public.auditoria WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'categorias' AS tabla, count(*) AS registros FROM public.categorias WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'clientes' AS tabla, count(*) AS registros FROM public.clientes WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'colores' AS tabla, count(*) AS registros FROM public.colores WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'compras' AS tabla, count(*) AS registros FROM public.compras WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'cotizaciones' AS tabla, count(*) AS registros FROM public.cotizaciones WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'detalle_compras' AS tabla, count(*) AS registros FROM public.detalle_compras WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'detalle_cotizaciones' AS tabla, count(*) AS registros FROM public.detalle_cotizaciones WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'detalle_transferencias' AS tabla, count(*) AS registros FROM public.detalle_transferencias WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'detalle_ventas' AS tabla, count(*) AS registros FROM public.detalle_ventas WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'etapas_produccion' AS tabla, count(*) AS registros FROM public.etapas_produccion WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'existencias' AS tabla, count(*) AS registros FROM public.existencias WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'imagenes_producto' AS tabla, count(*) AS registros FROM public.imagenes_producto WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'insumos' AS tabla, count(*) AS registros FROM public.insumos WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'movimientos_inventario' AS tabla, count(*) AS registros FROM public.movimientos_inventario WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'ordenes_produccion' AS tabla, count(*) AS registros FROM public.ordenes_produccion WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'pagos_venta' AS tabla, count(*) AS registros FROM public.pagos_venta WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'productos' AS tabla, count(*) AS registros FROM public.productos WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'proveedores' AS tabla, count(*) AS registros FROM public.proveedores WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'push_subscriptions' AS tabla, count(*) AS registros FROM public.push_subscriptions WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'rangos_mayoreo' AS tabla, count(*) AS registros FROM public.rangos_mayoreo WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'recetas_produccion' AS tabla, count(*) AS registros FROM public.recetas_produccion WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'tallas' AS tabla, count(*) AS registros FROM public.tallas WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'tenant_plans' AS tabla, count(*) AS registros FROM public.tenant_plans WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'tenant_settings' AS tabla, count(*) AS registros FROM public.tenant_settings WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'tipos_manga' AS tabla, count(*) AS registros FROM public.tipos_manga WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'transferencias' AS tabla, count(*) AS registros FROM public.transferencias WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'ubicaciones' AS tabla, count(*) AS registros FROM public.ubicaciones WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'user_profiles' AS tabla, count(*) AS registros FROM public.user_profiles WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'variantes_producto' AS tabla, count(*) AS registros FROM public.variantes_producto WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'ventas' AS tabla, count(*) AS registros FROM public.ventas WHERE tenant_id = (SELECT id FROM tienda)
UNION ALL
SELECT 'tenants', count(*) FROM public.tenants WHERE id = (SELECT id FROM tienda)
UNION ALL
SELECT 'imagenes_variante', count(*) FROM public.imagenes_variante i JOIN public.variantes_producto v ON v.id = i.variant_id WHERE v.tenant_id = (SELECT id FROM tienda)
),
fotos AS (
  SELECT image_url AS url FROM public.productos WHERE tenant_id = (SELECT id FROM tienda)
  UNION ALL SELECT url FROM public.imagenes_producto WHERE tenant_id = (SELECT id FROM tienda)
  UNION ALL SELECT i.url FROM public.imagenes_variante i
    JOIN public.variantes_producto v ON v.id = i.variant_id WHERE v.tenant_id = (SELECT id FROM tienda)
  UNION ALL SELECT logo_url FROM public.tenants WHERE id = (SELECT id FROM tienda)
),
tipos_foto AS (
  SELECT CASE
    WHEN url LIKE 'data:image/%' THEN 'imagen_incrustada_base64'
    WHEN url LIKE 'https://rlelirltxjlawwacxaim.supabase.co/storage/v1/object/%' THEN 'storage_origen'
    WHEN url ~ '^https?://' THEN 'otra_url_revisar'
    ELSE 'otra_referencia_revisar'
  END AS tipo, count(*) AS referencias
  FROM fotos WHERE nullif(btrim(url), '') IS NOT NULL GROUP BY 1
)
SELECT jsonb_pretty(jsonb_build_object(
  'tienda', (SELECT jsonb_build_object('id', id, 'nombre', name, 'slug', slug)
    FROM public.tenants WHERE id = (SELECT id FROM tienda)),
  'registros_por_tabla', (SELECT jsonb_agg(to_jsonb(c) ORDER BY tabla) FROM conteos c),
  'usuarios', (SELECT jsonb_build_object(
    'perfiles', count(*),
    'con_cuenta_auth', count(a.id),
    'sin_cuenta_auth', count(*) FILTER (WHERE a.id IS NULL),
    'activos', count(*) FILTER (WHERE p.is_active))
    FROM public.user_profiles p LEFT JOIN auth.users a ON a.id = p.id
    WHERE p.tenant_id = (SELECT id FROM tienda)),
  'inventario', (SELECT jsonb_build_object('piezas', coalesce(sum(quantity),0),
    'registros_negativos',count(*) FILTER (WHERE quantity < 0))
    FROM public.existencias WHERE tenant_id = (SELECT id FROM tienda)),
  'imagenes', coalesce((SELECT jsonb_agg(to_jsonb(f)) FROM tipos_foto f),'[]'::jsonb),
  'nota', 'Conteos de referencia, no respaldo. Las referencias de imagen pueden repetirse. Falta validar claves foráneas, archivos y Auth antes de importar.'
)) AS diagnostico_betel;
COMMIT;
