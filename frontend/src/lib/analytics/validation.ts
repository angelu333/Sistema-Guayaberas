const GA4_ID_REGEX = /^G-[A-Z0-9]{4,20}$/;
const META_PIXEL_ID_REGEX = /^\d{10,20}$/;

/**
 * Normaliza y valida un ID de Google Analytics 4 (ej. G-XXXXXXXXXX).
 * Retorna null si está vacío o no cumple el formato esperado.
 */
export function sanitizeGaMeasurementId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toUpperCase();
  if (!normalized) return null;
  return GA4_ID_REGEX.test(normalized) ? normalized : null;
}

/**
 * Normaliza y valida un ID numérico de Meta Pixel.
 * Retorna null si está vacío o no cumple el formato esperado.
 */
export function sanitizeMetaPixelId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = raw.trim();
  if (!normalized) return null;
  return META_PIXEL_ID_REGEX.test(normalized) ? normalized : null;
}
