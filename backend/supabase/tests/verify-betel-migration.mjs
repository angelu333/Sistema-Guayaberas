// Independent, read-only verification of the completed Betel migration.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Client } = require(process.argv[2]);
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8').split(/\r?\n/)
  .filter(line => line.trim() && !line.trim().startsWith('#')).map(line => { const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim()]; }));
const tenant = env.BETEL_TENANT_ID;
const quote = value => `"${value.replaceAll('"', '""')}"`;
function clientFor(side) {
  const certPath = `.migration-betel/${side.toLowerCase()}-ca.crt`;
  const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
  return new Client({ host: env[`${side}_DB_HOST`], port: Number(env[`${side}_DB_PORT`]), user: env[`${side}_DB_USER`], password: env[`${side}_DB_PASSWORD`], database: env[`${side}_DB_NAME`], ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) }, statement_timeout: 30000 });
}
function filterFor(table) { return table === 'tenants' ? 'id = $1' : table === 'imagenes_variante' ? 'variant_id in (select id from public.variantes_producto where tenant_id = $1)' : 'tenant_id = $1'; }
async function verify(client, side) {
  await client.connect(); await client.query('BEGIN READ ONLY');
  const columns = (await client.query(`select table_name, column_name from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`)).rows;
  const grouped = new Map();
  for (const column of columns) { if (!grouped.has(column.table_name)) grouped.set(column.table_name, []); grouped.get(column.table_name).push(column.column_name); }
  const tables = [...grouped].filter(([table, fields]) => table === 'tenants' || fields.includes('tenant_id')).map(([table]) => table);
  if (grouped.has('imagenes_variante')) tables.push('imagenes_variante');
  const counts = {};
  for (const table of [...new Set(tables)].sort()) counts[table] = Number((await client.query(`select count(*) as n from public.${quote(table)} where ${filterFor(table)}`, [tenant])).rows[0].n);
  const inventory = Number((await client.query('select coalesce(sum(quantity), 0) as n from public.existencias where tenant_id = $1', [tenant])).rows[0].n);
  const authUsers = Number((await client.query('select count(*) as n from auth.users u join public.user_profiles p on p.id = u.id where p.tenant_id = $1', [tenant])).rows[0].n);
  const sourcePrefix = `${env.SOURCE_SUPABASE_URL}/storage/v1/object/public/`;
  const destinationPrefix = `${env.DESTINATION_SUPABASE_URL}/storage/v1/object/public/`;
  let staleImageUrls = 0; let destinationImageUrls = 0;
  for (const [table, fields] of grouped) {
    if (!fields.some(field => /image|url|avatar/i.test(field))) continue;
    if (!fields.includes('tenant_id') && table !== 'imagenes_variante') continue;
    const filter = filterFor(table);
    for (const field of fields.filter(value => /image|url|avatar/i.test(value))) {
      const result = await client.query(`select count(*) filter (where ${quote(field)} like $2)::int as stale, count(*) filter (where ${quote(field)} like $3)::int as current from public.${quote(table)} where ${filter}`, [tenant, `${sourcePrefix}%`, `${destinationPrefix}%`]);
      staleImageUrls += result.rows[0].stale; destinationImageUrls += result.rows[0].current;
    }
  }
  await client.query('ROLLBACK');
  return { side, counts, inventory, authUsers, staleImageUrls, destinationImageUrls };
}
const source = clientFor('SOURCE'); const destination = clientFor('DESTINATION');
try {
  const left = await verify(source, 'SOURCE'); const right = await verify(destination, 'DESTINATION');
  const countMatch = JSON.stringify(left.counts) === JSON.stringify(right.counts);
  const report = { readOnly: true, recordsMatch: countMatch, sourceRecords: Object.values(left.counts).reduce((a, b) => a + b, 0), destinationRecords: Object.values(right.counts).reduce((a, b) => a + b, 0), sourceInventory: left.inventory, destinationInventory: right.inventory, sourceAuthUsers: left.authUsers, destinationAuthUsers: right.authUsers, oldImageUrlsInDestination: right.staleImageUrls, destinationStorageImageUrls: right.destinationImageUrls };
  report.valid = report.recordsMatch && report.sourceInventory === report.destinationInventory && report.sourceAuthUsers === report.destinationAuthUsers && report.oldImageUrlsInDestination === 0;
  console.log(JSON.stringify(report)); if (!report.valid) process.exitCode = 1;
} catch (error) { console.log(JSON.stringify({ readOnly: true, valid: false, code: String(error.code || 'VERIFY_FAILED').replace(/[^A-Z0-9_]/g, '') || 'VERIFY_FAILED' })); process.exitCode = 1; }
finally { await source.end().catch(() => {}); await destination.end().catch(() => {}); }
