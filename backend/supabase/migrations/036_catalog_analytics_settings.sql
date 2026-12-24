-- ============================================================
-- Migración 036: Campos de analítica para el catálogo público
-- Agrega IDs opcionales de Google Analytics (GA4) y Meta Pixel
-- en tenant_settings para que cada tienda mida visitas/clics
-- únicamente cuando el visitante acepta cookies de analítica.
-- ============================================================

ALTER TABLE public.tenant_settings
  ADD COLUMN IF NOT EXISTS ga_measurement_id TEXT,
  ADD COLUMN IF NOT EXISTS meta_pixel_id TEXT;

COMMENT ON COLUMN public.tenant_settings.ga_measurement_id IS
  'ID de medición opcional de Google Analytics 4 (ej. G-XXXXXXXXXX) para el catálogo público.';

COMMENT ON COLUMN public.tenant_settings.meta_pixel_id IS
  'ID numérico opcional de Meta Pixel (Facebook/Instagram) para el catálogo público.';
