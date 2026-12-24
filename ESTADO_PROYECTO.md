# Guayabera Manager

Actualizado el 2 de diciembre de 2026 a partir del código y las pruebas locales. Este documento reúne el contexto para retomar el proyecto y registra por separado los antecedentes de despliegue.

## Producto y arquitectura

Guayabera Manager administra talleres y tiendas de guayaberas. Cubre la confección, el inventario por sucursal, la venta de mostrador, el catálogo público y las cotizaciones de mayoreo. Varios despliegues en Vercel comparten el código y pueden apuntar a proyectos Supabase distintos. Cada base puede alojar varias empresas aisladas por `tenant_id` y políticas RLS. Para diagnosticar un problema, identifica la empresa, el despliegue y la base antes de probar.

| Área | Ubicación y alcance |
| --- | --- |
| Aplicación | [frontend/](frontend/) usa Next.js 16 con App Router, React 19, TypeScript, Tailwind y Zustand. Las pantallas están en `src/app`, los accesos a datos en `src/services` y los clientes de Supabase en `src/lib/supabase`. |
| Datos | [backend/supabase/](backend/supabase/) contiene el esquema PostgreSQL, migraciones, scripts y pruebas. Supabase también proporciona Auth y Storage. |
| Acceso y administración | `/login` y `/register` manejan el inicio de sesión y el alta de empresas. `/configuracion` administra la identidad de marca, los catálogos, usuarios y notificaciones. El rol `buyer` está limitado al catálogo y puede cerrar sesión desde ahí. |
| Productos, inventario y ventas | `/productos` gestiona modelos, variantes, fotos y portada. `/inventario`, `/sucursales` e `/inventario/transferencias` manejan existencias y traspasos. `/pos` vende por variante y sucursal y genera tickets. En el POS estándar, tarjeta registra un cobro realizado en una terminal externa. |
| Venta pública y mayoreo | `/catalogo/[slug]` muestra fotos y existencias por talla. El carrito estándar genera una cotización antes de abrir WhatsApp. `/cotizaciones` y `/cotizacion/[id]` permiten gestionar, compartir y ajustar cotizaciones, generar PDF y convertirlas a venta. |
| Taller y administración | `/produccion` organiza órdenes por etapas y registra el ingreso de piezas terminadas. `/insumos` gestiona materias primas y recetas. También están disponibles clientes, compras, proveedores, ventas, auditoría, reportes y el dashboard. |
| PWA | El manifiesto, los íconos y el service worker están en [frontend/public/](frontend/public/). Push depende de la tabla `push_subscriptions` y de la configuración VAPID y del dominio de cada despliegue. |

## Entorno local

El repositorio es `angelu333/Sistema-Guayaberas`. La copia local revisada está en la rama `main`, con base en `a48555b`. Hay cambios locales de checkout, pedidos y conexión de Mercado Pago para Betel, además de scripts, migraciones y documentación. Antes de retomar una tarea, usa `git status --short` para ver qué trabajo sigue en la copia local.

Desde la raíz:

```powershell
npm install
npm run dev:frontend
```

El servidor normal abre en `http://localhost:3005`. Desde `frontend` también funcionan `npm run dev`, `npm run lint` y `npm run build`. `npm test` ejecuta las regresiones locales de cotizaciones y pagos sin conectarse a tiendas reales. Consulta [las instrucciones de Next.js del repositorio](frontend/AGENTS.md) al editar el frontend.

Configura `frontend/.env.local` para desarrollo y las variables equivalentes en el despliegue correspondiente:

| Variable | Uso |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | URL del proyecto Supabase objetivo. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clave pública del mismo proyecto. |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave del mismo proyecto para operaciones privilegiadas. Se guarda exclusivamente en el servidor. |

Las variables particulares del piloto están en [frontend/betel-test.env.example](frontend/betel-test.env.example). Guarda las credenciales en archivos de entorno ignorados o en los secretos del alojamiento.

## Supabase y operación

- [schema_completo.sql](backend/supabase/schema_completo.sql) se ejecuta en una transacción y aborta si ya existe `public.tenants`. Úsalo para una base vacía. En una base existente, revisa el esquema y el historial antes de aplicar una migración incremental.
- Las migraciones de [backend/supabase/migrations/](backend/supabase/migrations/) incluyen 014 para push, 017 para compatibilidad de ventas en un esquema legado, 018 y 020 para reparaciones, 021 para keepalive, 022 para el rol comprador y 023–026 para las integraciones de pago de prueba. Comprueba cuáles existen en la base concreta. La 017 se escribió para un esquema legado específico.
- El alta pública en [auth.service.ts](frontend/src/services/auth.service.ts) crea empresa, configuración, plan, cuenta Auth y perfil mediante peticiones separadas. Con la confirmación de correo activada, `signUp` puede devolver un usuario sin sesión y el alta del perfil puede fallar por RLS. Si el despliegue ofrece registro inmediato, revisa que el proveedor Email y el registro estén habilitados y que la configuración de confirmación coincida con ese flujo. Queda pendiente endurecer el alta para evitar empresas o cuentas parciales. Para agregar integrantes a una empresa existente, el panel usa [la API de administración de usuarios](frontend/src/app/api/admin/users/route.ts).
- El [workflow de keepalive](.github/workflows/supabase-keepalive.yml) llama `public.keepalive()` los lunes y jueves a las 15:17 UTC. Usa el secreto `SUPABASE_KEEPALIVE_PROJECTS` con URL y clave pública por proyecto. La función comprueba acceso sin crear registros de negocio. [Guía de keepalive](backend/supabase/GUIA_KEEPALIVE_SUPABASE.md).

## Cotizaciones de Dzib

El reporte de octubre comparó las cotizaciones `COT-20261008-9437` y `COT-20261008-4897` para las mismas 28 prendas. La primera mostraba **$17,500 MXN**. La segunda mostraba **$13,500** como subtotal y aplicaba otro 18 %, por lo que terminaba en **$11,070**. Por ejemplo, dos prendas con precio regular de $550 y precio acordado de $450 debían sumar $900. El PDF mostraba $369 por pieza y $738 por las dos.

El commit `77163ed` conserva por separado el precio regular (`unit_price`) y el acordado (`final_unit_price`). La cantidad se multiplica por el precio acordado y el ejemplo da **$13,500 MXN** con un ahorro de **$4,000**. El cambio abarca el servicio, las pantallas de cotización y los PDF. La prueba local confirma creación, edición y cambios de cantidades. Si reaparece el reporte, comprueba también el PDF, la conversión a venta y la versión del despliegue que usa Dzib. El resultado local deja pendiente esa verificación con la tienda.

Puntos de entrada: [quotes.service.ts](frontend/src/services/quotes.service.ts), [quote-pdf.ts](frontend/src/lib/pdf/quote-pdf.ts) y [prueba de precios acordados](frontend/scripts/test-quote-agreed-prices.mjs).

## Betel

### Tienda real y migración

Guayaberas Betel (`guayaberas-betel`, tenant `98cb8d7c-202e-4cf0-857f-601abfe6b5ac`) se copió en octubre desde la base compartida a una propia. La verificación histórica reportó 1,855 registros de negocio, 1,028 piezas, dos cuentas Auth, 182 archivos de Storage copiados y 260 referencias de imágenes actualizadas. Esa comprobación midió conteos, inventario, usuarios y referencias. El logo de la empresa y la sincronización de cambios posteriores al corte quedaron fuera de la validación completa.

La [guía de separación de una tienda](backend/supabase/GUIA_BASE_NUEVA_Y_MIGRACION.md) describe cómo migrar un solo tenant, conservar IDs, relaciones, historial, folios e importes, y trasladar Auth y archivos de Storage. El [migrador](backend/supabase/migrate-betel.mjs) y el [verificador](backend/supabase/tests/verify-betel-migration.mjs) sirven como referencia de esa copia. Mantén el destino existente fuera de una nueva importación y revisa URLs de imágenes, logo, suscripciones push y acceso de usuarios si se retoma el caso.

### Piloto de pagos y envíos

El catálogo ficticio `/catalogo/betel-pruebas` usa otro tenant (`11111111-1111-4111-8111-11111111be7e`) en el despliegue de Betel. El piloto usa Checkout Pro con Orders API y un vendedor mexicano de prueba. Ofrece reservas de stock, confirmación del pago vía webhook, seguimiento privado del pedido y un panel de pedidos y envíos. Las reservas y ventas del piloto corresponden a la tienda ficticia.

- **Último estado de despliegue documentado, 21 de noviembre.** Betel tenía el instalador 024 y la protección de POS atómico 025 aplicados. Se confirmó el catálogo ficticio disponible y la conexión con Mercado Pago seguía pendiente. Las pruebas de compra completas también quedaban pendientes.
- **Código local revisado el 2 de diciembre.** `/pagos-prueba` y `/pedidos-prueba` usan `/api/admin/test-checkout`. La conexión desde el panel requiere la migración 026 y `BETEL_TEST_CREDENTIAL_KEY` en el servidor. El servidor verifica al vendedor de prueba y cifra las credenciales. Sigue aceptando las variables de entorno de prueba cuando falta una conexión guardada. El panel permite verificar cobros y gestionar envíos tras confirmar el pago.
- **Validación pendiente en el despliegue.** Confirmar la versión publicada, si la 026 ya se aplicó y si existe conexión activa. Comprobar la llegada de un webhook firmado, compras aprobadas y rechazadas, reservas y su efecto sobre ventas y stock. El endpoint `/api/test-checkout/reconcile` queda disponible para un programador externo con el secreto correspondiente.

La [guía de Betel Pruebas](backend/supabase/BETEL_PRUEBAS.md) contiene instalación, variables y casos de aceptación. La [preparación histórica de OAuth](backend/supabase/MERCADO_PAGO_SANDBOX.md) documenta el experimento anterior a este piloto.

El [procedimiento para activar la tienda oficial de Betel](backend/supabase/BETEL_PRODUCCION.md) cubre la migración 027, la conexión con la cuenta real y la compra controlada. La instalación de cobros oficiales inicia pausada.

La [guía de cobros para Avaris](backend/supabase/AVARIS_PRODUCCION.md) cubre la migración 028 y la conexión de su tienda con Mercado Pago. Avaris tiene rutas propias de administración, cobro y notificaciones dentro del mismo despliegue.

## Verificación local y CI

Desde `frontend`:

```powershell
npx tsc --noEmit
npm test
npm run build
```

Además, el workflow [verificacion.yml](.github/workflows/verificacion.yml) ejecuta en GitHub Actions la validación de tipos, pruebas unitarias/de seguridad, pruebas aisladas de PostgreSQL en PGlite (`test-fase1-db.mjs` y `test-fase2-db.mjs`) y la compilación de producción.

## Continuidad y migraciones recientes

- [034_fase1_seguridad_p0.sql](backend/supabase/migrations/034_fase1_seguridad_p0.sql): Cierra lectura anónima masiva de `cotizaciones` (reemplazada por `get_public_quote(uuid)`) y elimina políticas `INSERT` abiertas.
- [035_fase2_integridad_p1.sql](backend/supabase/migrations/035_fase2_integridad_p1.sql): Agrega `complete_pos_sale` (POS atómico universal para Dzib y tiendas estándar), `create_atomic_transfer` y descuenta `checkout_reservations` en el POS de Betel/Avaris.
- [CONTINUIDAD_Y_RESPALDOS.md](backend/supabase/CONTINUIDAD_Y_RESPALDOS.md): Guía de planes comerciales, respaldos de BD/Storage, simulacro de restauración y checklist de salida a producción.

## Referencias de diseño

- [Requisitos originales](Documento_Maestro_Requisitos_Sistema_Guayaberas.md) conserva el alcance inicial y las reglas planteadas para el negocio.
- [Plan de desarrollo](PLAN_DESARROLLO.md) conserva las etapas y decisiones iniciales. Los estados de avance allí corresponden a ese plan histórico.
- [Esquema de base de datos](DATABASE_SCHEMA.md) documenta el modelo inicial. Para nombres, columnas y contratos actuales, consulta el SQL del repositorio y el esquema real del despliegue.
