# Base de Datos (Supabase) · Guayabera Manager

Esta carpeta reúne el esquema consolidado, el historial de migraciones y las guías operativas de PostgreSQL/Supabase.

## Cómo instalar el sistema para un cliente nuevo

### Opción 1 · En una base compartida (Multi-tenant / SaaS)
- **0 scripts SQL.** Cada empresa se aísla por `tenant_id` y políticas RLS.
- Solo registra la nueva empresa desde `/register`.

### Opción 2 · En un proyecto Supabase nuevo y exclusivo para el cliente
- Ejecuta **únicamente un archivo**: [schema_completo.sql](schema_completo.sql) en el **SQL Editor** de Supabase.
- Ya incluye todas las tablas, índices, `keepalive`, rol `buyer`, campos de analítica (`036`), políticas RLS blindadas (`015`, `034`, `037`) y operaciones atómicas de caja, traspasos, cancelaciones, cotizaciones y producción (`035`, `038`).
- Está protegido para abortar si detecta una base ya ocupada (`public.tenants`). **No ejecutes migraciones históricas encima de una instalación nueva.**

## Estructura de carpetas

| Ruta | Qué contiene |
|---|---|
| `schema_completo.sql` | Instalador maestro consolidado (estado actual hasta migración `038`) para bases vacías. |
| `config.toml` | Configuración local del CLI de Supabase. |
| `docs/` | Guías operativas de producción, respaldos, keepalive, migración entre bases y cobros en línea. |
| `migrations/` | Historial incremental (`001`–`038`). Solo se usa para actualizar bases antiguas ya en operación. |
| `betel-pruebas/` | Scripts exclusivos del entorno sandbox ficticio `betel-pruebas` (no aplicar en clientes nuevos). |
| `seed/` | Semilla SQL de referencia. |
| `tests/` | Prueba aislada en memoria (`schema-smoke.mjs` con PGlite). |
