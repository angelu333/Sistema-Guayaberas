# Continuidad, Respaldos y Salida a Producción — Guayabera Manager

Documento operativo para los **dos despliegues** del repositorio (**Guayaberas Dzib** y **Guayaberas Betel + Avaris Moda Atemporal**), conforme a las secciones 3, 5 y 8 de [AGENTS.md](../../../AGENTS.md).

## 1. Inventario de Entornos y Planes Comerciales

| Componente | Despliegue 1 (Guayaberas Dzib) | Despliegue 2 (Betel + Avaris) | Requisito comercial |
|---|---|---|---|
| **Frontend / APIs** | Proyecto Vercel Dzib (`main`) | Proyecto Vercel Betel (`main`) | **Vercel Pro** (el plan Hobby prohíbe uso comercial). |
| **Base de datos y Auth** | Proyecto Supabase Dzib | Proyecto Supabase Betel | **Supabase Pro** recomendado (respaldos diarios de 7 días y sin pausas por inactividad). |
| **Storage (imágenes)** | Bucket `product-images` (Dzib) | Bucket `product-images` (Betel/Avaris) | **Importante:** los respaldos automáticos de BD de Supabase **NO incluyen** los archivos físicos de Storage (`storage.objects`). |
| **Keepalive** | `.github/workflows/supabase-keepalive.yml` | `.github/workflows/supabase-keepalive.yml` | Activo lunes y jueves 15:17 UTC vía `SUPABASE_KEEPALIVE_PROJECTS`. |

## 2. Objetivos de Recuperación (RPO / RTO)

Completar y aprobar con cada cliente antes de declarar cobertura de continuidad:
- **RPO (pérdida máxima de datos tolerable):** p. ej. 24 horas (respaldo diario Pro) o minutos (con PITR).
- **RTO (tiempo objetivo de recuperación):** tiempo máximo aceptable para restaurar operación de POS/catálogo.
- **Alternativa manual:** registro temporal en libreta/hoja de cálculo de folios, prendas, tallas y método de pago ante caída prolongada de internet o proveedor.

## 3. Procedimiento de Respaldo y Simulacro de Restauración

1. **Respaldo de base de datos (PostgreSQL):**
   - En **Supabase Pro**, verificar diariamente en *Database → Backups* que existan snapshots automáticos recientes.
   - Si algún proyecto sigue en **Supabase Free** (sin respaldos automáticos), programar exportación manual periódica con Supabase CLI (`supabase db dump`) hacia almacenamiento cifrado externo.
2. **Respaldo independiente de Storage (`product-images`):**
   - Dado que los respaldos de BD solo guardan metadatos y no los binarios de `storage.objects`, respaldar periódicamente los objetos de `product-images` de cada proyecto (por ejemplo sincronizando hacia un bucket externo o almacenamiento local cifrado).
3. **Simulacro de restauración en entorno aislado (nunca en producción):**
   - Crear un proyecto Supabase temporal o instancia local aislada.
   - Restaurar el respaldo más reciente de la base y una muestra de imágenes de `product-images`.
   - Verificar: conteo de `ventas`, totales monetarios, `existencias`, acceso por rol (`admin`, `seller`, `buyer`) y visualización de fotos.
   - Registrar fecha, tiempo real de recuperación (vs. RTO) y antigüedad de los datos (vs. RPO).

## 4. Reversión ante Fallo de Despliegue

- **Frontend (Vercel):** Usar *Instant Rollback* en el panel de Vercel hacia el despliegue anterior verificado. **Nota:** revertir Vercel **no** revierte migraciones SQL ni cobros ya procesados en Mercado Pago.
- **Base de datos (Supabase):** Las migraciones `034` y `035` están diseñadas para ser compatibles hacia atrás con el frontend publicado; ante un incidente grave, preservar primero el estado actual antes de restaurar y conciliar ventas/movimientos posteriores al corte.

## 5. Lista de Verificación Previa a Publicar (por versión)

- [ ] CI en GitHub Actions ([verificacion.yml](../../../.github/workflows/verificacion.yml)) en verde (`tsc`, `npm test`, PGlite y `next build`).
- [ ] Variables obligatorias comprobadas en Vercel (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, y secretos de Mercado Pago donde aplique).
- [ ] Migraciones pendientes aplicadas en el orden acordado (`035` antes del frontend de Fase 2; `034` después del frontend de Fase 1).
- [ ] Plan comercial activo en Vercel y Supabase (sin uso comercial sobre plan Hobby).
- [ ] Respaldo reciente verificado + simulacro de restauración documentado.
- [ ] Pruebas inocuas posteriores al despliegue (enlace `/cotizacion/[id]` en incógnito, carga de `/pos`, `/inventario` y `/catalogo/[slug]`).
