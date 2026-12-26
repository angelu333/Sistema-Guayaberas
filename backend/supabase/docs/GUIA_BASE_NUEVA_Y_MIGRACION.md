# Base nueva y separación de una tienda

El archivo `../schema_completo.sql` es una instalación para una base vacía. No es
una actualización de producción. Aborta si encuentra `public.tenants` y ejecuta
la instalación en una transacción. No ejecutar luego las migraciones históricas
001–017: representan versiones anteriores y algunas contienen nombres antiguos.

Incluye contratos actuales de ventas/pagos, clientes, cotizaciones/mayoreo,
compras/proveedores, producción, insumos/recetas, auditoría, imágenes, sucursales
y push. Incluye los RPC de tickets y transferencias. Sus secuencias admiten saltos
y no prometen numeración consecutiva por negocio o día.

## Preparación de una migración (no ejecutada todavía)

1. Identificar proyecto origen, destino y UUID de la tienda. No asumir el tenant
   de Dzib ni exportar toda la base compartida. Respaldar origen y esquema real.
2. Inventariar TODAS las tablas reales (incluidas tablas personalizadas), columnas,
   restricciones, funciones, disparadores, permisos, cantidad de filas y archivos.
   Comparar con destino: el esquema del repositorio no convierte automáticamente
   columnas antiguas. No renombrar porcentajes/importes sin comprobar su significado.
3. Crear destino vacío, instalar esquema y probar con datos desechables antes de
   importar datos reales. Registrar resultados y un plan de retorno al origen.
4. Exportar por tenant_id; imágenes_variante se selecciona a través de variantes
   de esa tienda. Revisar también registros globales compartidos referenciados.
   Conservar UUID, relaciones, fechas, estado, importes, folios e historial.
5. Migrar Auth de forma compatible o crear usuarios con un mapa explícito de UUID.
   Revisar TODAS las referencias a auth.users y user_profiles antes de importar:
   vendedores, movimientos, auditoría, cotizaciones, compras y producción.
   No copiar usuarios de otras tiendas ni asumir que copiar perfiles permite login.
6. En destino y durante una importación transaccional controlada, desactivar SOLO
   trg_initialize_tenant_defaults y trg_update_stock_on_movement, importar empresa,
   catálogos, perfiles, operaciones, historial y existencias en orden de dependencias,
   y reactivar ambos antes de COMMIT. No desactivar las claves foráneas ni todos los
   disparadores. Así no se crean catálogos extra ni se aplica dos veces el historial
   sobre las existencias. Este paso necesita un script específico tras inspeccionar
   origen; no ejecutarlo manualmente en la base compartida.
7. Copiar archivos reales directamente entre Supabase y un proceso local, no por
   /api/upload de Vercel. Inventariar logos, galerías y fotos por variante; seguir
   URLs también fuera de carpetas tenant y detectar data:image (base64), referencias
   externas y archivos compartidos. Copiar solo archivos usados por esa tienda;
   verificar cantidad, tamaño y hash y reemplazar únicamente URLs del origen.
   Un dump SQL no contiene los bytes de Storage. Los límites de Supabase sí aplican.
8. Push: conservar historial si se requiere, pero no activar suscripciones antiguas
   ciegamente. El nuevo origen web requiere revisar VAPID y volver a suscribir los
   navegadores. No enviar avisos de prueba a dispositivos del cliente.
9. Comparar origen/destino por tabla e ID, importes, pagos por método, ventas y
   cotizaciones por estado, existencias por SKU/sucursal y archivos sin enlaces rotos.
   Reconciliar registros legados no compatibles antes de abrir la operación.
10. Crear el despliegue apuntando al destino: NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY del MISMO proyecto.
    Configurar URLs de Auth y secretos push si se usan. Nunca exponer service role
    como NEXT_PUBLIC. Un proyecto nuevo del mismo equipo Vercel no reinicia cuotas.
11. Probar login/permisos, POS con tres métodos, PDF, catálogo, cotización pública
    y conversión, sucursales, producción y compras. Acordar corte breve de escrituras,
    sincronizar cambios finales y repetir reconciliación. Conservar origen respaldado;
    no borrar la tienda al terminar ni devolver tráfico sin reconciliar ventas nuevas.

## Límites conocidos que requieren revisión antes del corte

- La app registra ventas con varias peticiones independientes: aún no es una sola
  transacción de venta. La conversión actual selecciona efectivo y no pasa sucursal.
  Este cambio de esquema no modifica esos comportamientos del frontend.
- Las políticas heredadas de lectura pública del catálogo y cotizaciones no son
  una protección de enlaces secretos: un UUID no reemplaza autorización. Revisar
  políticas y endpoints públicos antes de prometer aislamiento total de información.
- El registro de empresas del frontend utiliza inserciones previas al login; las
  políticas de alta heredadas son permisivas. Requiere un trabajo específico de
  seguridad/onboarding para endurecerlo sin romper el registro existente.
- No aplicar 017 sobre una base nueva consolidada; fue una reparación del POS
  legado concreto y hace referencia a columnas antiguas (por ejemplo total).

## Validación local reproducible

Instalar @electric-sql/pglite en una carpeta temporal y ejecutar:

    node backend/supabase/tests/schema-smoke.mjs <ruta-absoluta-a-pglite/dist/index.js>

La prueba crea PostgreSQL en memoria y simula solo auth/storage y roles de Supabase.
Comprueba instalación, contratos de columnas, pagos, inventario, cotizaciones y
permisos básicos. No sustituye pruebas de PostgREST, Auth real, Storage o tickets PDF.
