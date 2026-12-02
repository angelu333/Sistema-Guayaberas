// Read-only catalog diagnosis for the Betel migration.
// It reports aggregate counts only; it never prints credentials or customer records.
import { readFileSync, existsSync } from 'node:fs';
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
const refs = { DESTINATION: 'mqhqlvmyvhdecgzicsyg' };

if (env.BETEL_TENANT_ID !== tenantId) throw new Error('Identificador de Betel inesperado.');

async function count(side, path) {
  const response = await fetch(`${env[`${side}_SUPABASE_URL`]}/rest/v1/${path}`, {
    method: 'HEAD',
    headers: {
      apikey: env[`${side}_SERVICE_ROLE_KEY`],
      Authorization: `Bearer ${env[`${side}_SERVICE_ROLE_KEY`]}`,
      Prefer: 'count=exact',
    },
  });
  if (!response.ok) throw new Error(`${side}: consulta de diagnóstico rechazada.`);
  const range = response.headers.get('content-range');
  return Number(range?.split('/').at(-1) ?? 0);
}

async function relationIsAvailable(side) {
  const response = await fetch(
    `${env[`${side}_SUPABASE_URL`]}/rest/v1/variantes_producto?tenant_id=eq.${tenantId}&is_active=is.true&productos.is_active=eq.true&select=id,productos!inner(is_active)`,
    {
      method: 'HEAD',
      headers: {
        apikey: env[`${side}_SERVICE_ROLE_KEY`],
        Authorization: `Bearer ${env[`${side}_SERVICE_ROLE_KEY`]}`,
        Prefer: 'count=exact',
      },
    },
  );
  return response.ok;
}

async function fullCatalogQueryIsAvailable(side) {
  const select = 'id,productos!inner(id,categorias(id),imagenes_producto(id)),colores(id),tallas(id),tipos_manga(id)';
  const params = new URLSearchParams({
    tenant_id: `eq.${tenantId}`,
    is_active: 'is.true',
    'productos.is_active': 'eq.true',
    select,
  });
  const response = await fetch(`${env[`${side}_SUPABASE_URL`]}/rest/v1/variantes_producto?${params}`, {
    method: 'HEAD',
    headers: {
      apikey: env[`${side}_SERVICE_ROLE_KEY`],
      Authorization: `Bearer ${env[`${side}_SERVICE_ROLE_KEY`]}`,
      Prefer: 'count=exact',
    },
  });
  return response.ok;
}

async function diagnose(side, projectRef) {
  if (env[`${side}_SUPABASE_URL`] !== `https://${projectRef}.supabase.co`) {
    throw new Error(`${side}: proyecto inesperado.`);
  }
  const filter = `tenant_id=eq.${tenantId}`;
  const [productsTotal, productsActive, variantsTotal, variantsActive, productRelationAvailable, fullCatalogQueryAvailable] = await Promise.all([
    count(side, `productos?${filter}&select=id`),
    count(side, `productos?${filter}&is_active=is.true&select=id`),
    count(side, `variantes_producto?${filter}&select=id`),
    count(side, `variantes_producto?${filter}&is_active=is.true&select=id`),
    relationIsAvailable(side),
    fullCatalogQueryIsAvailable(side),
  ]);
  return { side, readOnly: true, productsTotal, productsActive, variantsTotal, variantsActive, productRelationAvailable, fullCatalogQueryAvailable };
}

const results = [];
for (const [side, ref] of Object.entries(refs)) results.push(await diagnose(side, ref));
console.log(JSON.stringify(results));
