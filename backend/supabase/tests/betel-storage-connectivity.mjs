// Read-only connectivity check for Betel asset migration. Does not reveal URLs or files.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Client } = require(process.argv[2]);
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8').split(/\r?\n/)
  .filter(line => line.trim() && !line.trim().startsWith('#')).map(line => { const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim()]; }));
const certPath = '.migration-betel/source-ca.crt';
const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
const source = new Client({ host: env.SOURCE_DB_HOST, port: Number(env.SOURCE_DB_PORT), user: env.SOURCE_DB_USER, password: env.SOURCE_DB_PASSWORD, database: env.SOURCE_DB_NAME, ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) } });
try {
  await source.connect();
  await source.query('BEGIN READ ONLY');
  const row = (await source.query(`select url from public.imagenes_producto where tenant_id = $1 and url like '%/storage/v1/object/%' limit 1`, [env.BETEL_TENANT_ID])).rows[0];
  await source.query('ROLLBACK');
  if (!row) throw new Error('No hay imagen Storage para probar.');
  const headers = key => ({ apikey: key, Authorization: `Bearer ${key}` });
  const image = await fetch(row.url, { headers: headers(env.SOURCE_SERVICE_ROLE_KEY) });
  const buckets = await fetch(`${env.DESTINATION_SUPABASE_URL}/storage/v1/bucket`, { headers: headers(env.DESTINATION_SERVICE_ROLE_KEY) });
  console.log(JSON.stringify({ readOnly: true, sourceImageStatus: image.status, sourceImageBytes: Number(image.headers.get('content-length') || 0), destinationBucketsStatus: buckets.status }));
} catch (error) {
  console.log(JSON.stringify({ readOnly: true, code: String(error.code || 'STORAGE_CHECK_FAILED').replace(/[^A-Z0-9_]/g, '') || 'STORAGE_CHECK_FAILED', message: String(error.message || '').replace(/[\r\n]/g, ' ') }));
  process.exitCode = 1;
} finally { await source.end().catch(() => {}); }
