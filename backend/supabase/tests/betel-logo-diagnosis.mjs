// Reports the Betel logo format and payload size without exposing image data.
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.migration-betel.local', 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
);

const tenantId = '98cb8d7c-202e-4cf0-857f-601abfe6b5ac';
const baseUrl = env.DESTINATION_SUPABASE_URL;
const key = env.DESTINATION_SERVICE_ROLE_KEY;
if (baseUrl !== 'https://mqhqlvmyvhdecgzicsyg.supabase.co' || !key) throw new Error('Destino inesperado.');

const response = await fetch(`${baseUrl}/rest/v1/tenants?id=eq.${tenantId}&select=logo_url`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
});
if (!response.ok) throw new Error('No se pudo consultar el logo.');
const [{ logo_url: logoUrl = null } = {}] = await response.json();
const match = typeof logoUrl === 'string' ? /^data:([^;,]+);base64,(.*)$/s.exec(logoUrl) : null;
const imagesResponse = await fetch(`${baseUrl}/rest/v1/imagenes_producto?tenant_id=eq.${tenantId}&select=url`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
});
if (!imagesResponse.ok) throw new Error('No se pudieron consultar las imágenes de producto.');
const images = await imagesResponse.json();
const embeddedImages = images
  .map((image) => /^data:([^;,]+);base64,(.*)$/s.exec(image.url || ''))
  .filter(Boolean);
const productsResponse = await fetch(`${baseUrl}/rest/v1/productos?tenant_id=eq.${tenantId}&select=image_url`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
});
if (!productsResponse.ok) throw new Error('No se pudieron consultar las imágenes principales.');
const products = await productsResponse.json();
const embeddedProductImages = products
  .map((product) => /^data:([^;,]+);base64,(.*)$/s.exec(product.image_url || ''))
  .filter(Boolean);
console.log(JSON.stringify({
  hasLogo: Boolean(logoUrl),
  embeddedBase64: Boolean(match),
  mimeType: match?.[1] ?? null,
  decodedBytes: match ? Math.floor((match[2].length * 3) / 4) : null,
  urlHost: match || !logoUrl ? null : new URL(logoUrl).host,
  productImages: {
    total: images.length,
    embeddedBase64: embeddedImages.length,
    embeddedDecodedBytes: embeddedImages.reduce((total, image) => total + Math.floor((image[2].length * 3) / 4), 0),
  },
  mainProductImages: {
    total: products.length,
    embeddedBase64: embeddedProductImages.length,
    embeddedDecodedBytes: embeddedProductImages.reduce((total, image) => total + Math.floor((image[2].length * 3) / 4), 0),
  },
}));
