// Read-only asset and Auth inventory for the Betel migration. Never logs URLs, names, emails or tokens.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require(process.argv[2]);
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8')
  .split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
    const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  }));
const tenant = env.BETEL_TENANT_ID;
const certPath = '.migration-betel/source-ca.crt';
const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
const client = new Client({ host: env.SOURCE_DB_HOST, port: Number(env.SOURCE_DB_PORT), user: env.SOURCE_DB_USER,
  password: env.SOURCE_DB_PASSWORD, database: env.SOURCE_DB_NAME,
  ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) }, connectionTimeoutMillis: 15000, statement_timeout: 30000 });

try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const assetColumns = (await client.query(`select table_name, column_name
    from information_schema.columns
    where table_schema = 'public' and (column_name ilike '%image%' or column_name ilike '%url%' or column_name ilike '%avatar%')
    order by table_name, column_name`)).rows;
  const assets = [];
  for (const { table_name, column_name } of assetColumns) {
    const hasTenant = (await client.query(`select exists(
      select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'tenant_id'
    ) as yes`, [table_name])).rows[0].yes;
    if (!hasTenant) continue;
    const table = `"${table_name.replaceAll('"', '""')}"`;
    const column = `"${column_name.replaceAll('"', '""')}"`;
    const row = (await client.query(`select count(*) filter (where ${column} is not null and ${column} <> '')::int as references,
      count(*) filter (where ${column} like 'data:image/%')::int as embedded_base64,
      count(*) filter (where ${column} like '%/storage/v1/object/%')::int as supabase_storage,
      count(*) filter (where ${column} is not null and ${column} <> '' and ${column} not like 'data:image/%' and ${column} not like '%/storage/v1/object/%')::int as other_reference
      from public.${table} where tenant_id = $1`, [tenant])).rows[0];
    if (Number(row.references)) assets.push({ table: table_name, column: column_name, ...row });
  }
  const buckets = (await client.query('select count(*)::int as total, count(*) filter (where public)::int as public_buckets from storage.buckets')).rows[0];
  const authStructures = {};
  for (const table of ['users', 'identities']) {
    authStructures[table] = (await client.query(`select column_name, data_type, is_nullable
      from information_schema.columns where table_schema = 'auth' and table_name = $1 order by ordinal_position`, [table])).rows;
  }
  const authCounts = (await client.query(`select count(*)::int as users,
    (select count(*)::int from auth.identities i join public.user_profiles p on p.id = i.user_id where p.tenant_id = $1) as identities
    from auth.users u join public.user_profiles p on p.id = u.id where p.tenant_id = $1`, [tenant])).rows[0];
  await client.query('ROLLBACK');
  console.log(JSON.stringify({ readOnly: true, assetReferences: assets, storageBuckets: buckets,
    auth: { ...authCounts, userColumns: authStructures.users.length, identityColumns: authStructures.identities.length } }));
} catch (error) {
  console.log(JSON.stringify({ readOnly: true, errorCode: String(error.code || 'UNKNOWN').replace(/[^A-Z0-9_]/g, '') || 'UNKNOWN' }));
  process.exitCode = 1;
} finally { await client.end().catch(() => {}); }
