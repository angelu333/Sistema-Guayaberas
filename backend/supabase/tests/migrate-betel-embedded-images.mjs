// Moves Betel's embedded base64 images into Supabase Storage.
// Each database URL is changed only after its corresponding file uploads successfully.
import { readFileSync } from 'node:fs';

const apply = process.argv.includes('--apply');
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
const bucket = 'product-images';
if (baseUrl !== 'https://mqhqlvmyvhdecgzicsyg.supabase.co' || !key) throw new Error('Destino inesperado.');

const headers = { apikey: key, Authorization: `Bearer ${key}` };
const embedded = (value) => {
  const match = typeof value === 'string' ? /^data:([^;,]+);base64,(.*)$/s.exec(value) : null;
  if (!match) return null;
  return { contentType: match[1], bytes: Buffer.from(match[2], 'base64') };
};
const extension = (contentType) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[contentType] || 'bin');

async function get(path) {
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, { headers });
  if (!response.ok) throw new Error(`Lectura rechazada: ${path}`);
  return response.json();
}

const [tenants, productImages, products] = await Promise.all([
  get(`tenants?id=eq.${tenantId}&select=id,logo_url`),
  get(`imagenes_producto?tenant_id=eq.${tenantId}&select=id,url`),
  get(`productos?tenant_id=eq.${tenantId}&select=id,image_url`),
]);

const work = [
  ...tenants.map((row) => ({ table: 'tenants', column: 'logo_url', id: row.id, value: row.logo_url, label: 'logo' })),
  ...productImages.map((row) => ({ table: 'imagenes_producto', column: 'url', id: row.id, value: row.url, label: 'gallery' })),
  ...products.map((row) => ({ table: 'productos', column: 'image_url', id: row.id, value: row.image_url, label: 'main' })),
].map((row) => ({ ...row, image: embedded(row.value) })).filter((row) => row.image);

console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', embeddedImages: work.length, totalBytes: work.reduce((sum, row) => sum + row.image.bytes.length, 0) }));
if (!apply) process.exit(0);

for (const [index, row] of work.entries()) {
  const path = `${tenantId}/catalog-assets/${row.label}-${row.id}.${extension(row.image.contentType)}`;
  const upload = await fetch(`${baseUrl}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': row.image.contentType, 'x-upsert': 'true' },
    body: row.image.bytes,
  });
  if (!upload.ok) throw new Error(`No se pudo subir la imagen ${index + 1}.`);

  const publicUrl = `${baseUrl}/storage/v1/object/public/${bucket}/${path}`;
  const update = await fetch(`${baseUrl}/rest/v1/${row.table}?id=eq.${row.id}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ [row.column]: publicUrl }),
  });
  if (!update.ok) throw new Error(`No se pudo actualizar la referencia ${index + 1}.`);
}

console.log(JSON.stringify({ migrated: work.length, bucket }));
