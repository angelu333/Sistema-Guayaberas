/*
 * Betel tenant migration.
 * Default mode is a read-only dry run. Use --execute only after reviewing its plan.
 * It never reads or copies data from tenants other than BETEL_TENANT_ID.
 */
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require(process.argv[2]);
const execute = process.argv.includes('--execute');
const skipAssets = process.argv.includes('--skip-assets');
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8')
  .split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
    const i = line.indexOf('='); return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  }));
const tenant = '98cb8d7c-202e-4cf0-857f-601abfe6b5ac';
const refs = { SOURCE: 'rlelirltxjlawwacxaim', DESTINATION: 'mqhqlvmyvhdecgzicsyg' };

for (const side of Object.keys(refs)) {
  if (env[`${side}_DB_USER`] !== `postgres.${refs[side]}` || env[`${side}_SUPABASE_URL`] !== `https://${refs[side]}.supabase.co`) {
    throw new Error(`${side}: configuración local de proyecto inesperada.`);
  }
}
if (env.BETEL_TENANT_ID !== tenant) throw new Error('El tenant configurado no es Betel.');

const quote = value => `"${value.replaceAll('"', '""')}"`;
const sameSet = (left, right) => left.length === right.length && left.every(item => right.some(candidate => JSON.stringify(candidate) === JSON.stringify(item)));
function clientFor(side) {
  const certPath = `.migration-betel/${side.toLowerCase()}-ca.crt`;
  const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
  return new Client({ host: env[`${side}_DB_HOST`], port: Number(env[`${side}_DB_PORT`]), user: env[`${side}_DB_USER`],
    password: env[`${side}_DB_PASSWORD`], database: env[`${side}_DB_NAME`],
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) }, connectionTimeoutMillis: 15000, statement_timeout: 60000 });
}
async function publicMetadata(client) {
  const columns = (await client.query(`select table_name, column_name, data_type, udt_name, is_nullable, ordinal_position
    from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`)).rows;
  const foreignKeys = (await client.query(`select tc.table_name as child, ccu.table_name as parent
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
    join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
    where tc.table_schema = 'public' and tc.constraint_type = 'FOREIGN KEY'
    group by tc.table_name, ccu.table_name`)).rows;
  const byTable = new Map();
  for (const column of columns) {
    if (!byTable.has(column.table_name)) byTable.set(column.table_name, []);
    byTable.get(column.table_name).push(column);
  }
  return { columns, foreignKeys, byTable };
}
async function authColumns(client, table) {
  // Auth may expose generated compatibility columns (for example confirmed_at).
  // PostgreSQL recalculates them, so they must not be inserted explicitly.
  return (await client.query(`select column_name, data_type, udt_name, is_nullable, ordinal_position
    from information_schema.columns where table_schema = 'auth' and table_name = $1
      and is_generated = 'NEVER' order by ordinal_position`, [table])).rows;
}
function tenantTables(metadata) {
  const scoped = [...metadata.byTable.entries()]
    .filter(([name, columns]) => name === 'tenants' || columns.some(column => column.column_name === 'tenant_id'))
    .map(([name]) => name);
  // This legacy table is scoped through its parent variant rather than tenant_id.
  if (metadata.byTable.has('imagenes_variante')) scoped.push('imagenes_variante');
  return [...new Set(scoped)].sort();
}
function migrationOrder(tables, foreignKeys) {
  const pending = new Map(tables.filter(table => table !== 'user_profiles').map(table => [table, new Set()]));
  for (const { child, parent } of foreignKeys) {
    if (child !== 'user_profiles' && parent !== 'user_profiles' && pending.has(child) && pending.has(parent) && child !== parent) {
      pending.get(child).add(parent);
    }
  }
  const order = [];
  while (pending.size) {
    const ready = [...pending.entries()].filter(([, dependencies]) => [...dependencies].every(dependency => order.includes(dependency)))
      .map(([table]) => table).sort();
    if (!ready.length) throw new Error('Hay un ciclo de relaciones; migración cancelada antes de escribir.');
    for (const table of ready) { order.push(table); pending.delete(table); }
  }
  const tenantPosition = order.indexOf('tenants');
  if (tenantPosition !== 0) throw new Error('La tabla tenants no quedó primero; migración cancelada.');
  return order;
}
function tableColumns(metadata, table) { return metadata.byTable.get(table).map(column => column.column_name); }
async function tenantCount(client, table) {
  const filter = table === 'tenants' ? 'id = $1'
    : table === 'imagenes_variante' ? 'variant_id in (select id from public.variantes_producto where tenant_id = $1)'
      : 'tenant_id = $1';
  return Number((await client.query(`select count(*) as n from public.${quote(table)} where ${filter}`, [tenant])).rows[0].n);
}
async function allDestinationRows(client, tables) {
  let total = 0;
  for (const table of tables) total += Number((await client.query(`select count(*) as n from public.${quote(table)}`)).rows[0].n);
  return total;
}
async function assetPlan(source, metadata) {
  const assetColumns = metadata.columns.filter(column => /image|url|avatar/i.test(column.column_name))
    .filter(column => metadata.byTable.get(column.table_name).some(candidate => candidate.column_name === 'tenant_id') || column.table_name === 'imagenes_variante');
  const references = [];
  for (const { table_name, column_name } of assetColumns) {
    const filter = table_name === 'imagenes_variante'
      ? 'variant_id in (select id from public.variantes_producto where tenant_id = $1)'
      : 'tenant_id = $1';
    const result = await source.query(`select ${quote(column_name)} as asset from public.${quote(table_name)}
      where ${filter} and ${quote(column_name)} is not null and ${quote(column_name)} <> ''`, [tenant]);
    for (const { asset } of result.rows) references.push({ table: table_name, column: column_name, asset });
  }
  const prefix = `${env.SOURCE_SUPABASE_URL}/storage/v1/object/public/`;
  const objects = new Map();
  let embedded = 0;
  for (const { asset } of references) {
    if (asset.startsWith('data:image/')) { embedded += 1; continue; }
    if (!asset.startsWith(prefix)) throw new Error('Se encontró una referencia de imagen fuera de Supabase Storage; migración cancelada.');
    const suffix = asset.slice(prefix.length);
    const separator = suffix.indexOf('/');
    if (separator < 1) throw new Error('Se encontró una ruta de Storage inválida; migración cancelada.');
    const bucket = decodeURIComponent(suffix.slice(0, separator));
    const path = decodeURIComponent(suffix.slice(separator + 1));
    objects.set(`${bucket}/${path}`, { bucket, path, sourceUrl: asset });
  }
  return { references: references.length, embedded, objects: [...objects.values()] };
}
async function bucketDefinitions(source, objects) {
  const ids = [...new Set(objects.map(object => object.bucket))];
  if (!ids.length) return [];
  const result = await source.query(`select id, name, public, file_size_limit, allowed_mime_types
    from storage.buckets where id = any($1::text[]) order by id`, [ids]);
  if (result.rows.length !== ids.length) throw new Error('No se localizaron todos los buckets de las imágenes; migración cancelada.');
  return result.rows;
}
function storageHeaders(key) { return { apikey: key, Authorization: `Bearer ${key}` }; }
async function ensureBuckets(destination, buckets) {
  for (const bucket of buckets) {
    const check = await fetch(`${env.DESTINATION_SUPABASE_URL}/storage/v1/bucket/${encodeURIComponent(bucket.id)}`, { headers: storageHeaders(env.DESTINATION_SERVICE_ROLE_KEY) });
    if (check.status === 404) {
      const create = await fetch(`${env.DESTINATION_SUPABASE_URL}/storage/v1/bucket`, { method: 'POST', headers: { ...storageHeaders(env.DESTINATION_SERVICE_ROLE_KEY), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: bucket.id, name: bucket.name, public: bucket.public, file_size_limit: bucket.file_size_limit, allowed_mime_types: bucket.allowed_mime_types }) });
      if (!create.ok) throw new Error('No se pudo crear un bucket destino; migración detenida antes de copiar datos.');
    } else if (!check.ok) {
      throw new Error('No se pudo verificar un bucket destino.');
    }
  }
}
async function copyObjects(objects) {
  let copied = 0;
  console.log(JSON.stringify({ phase: 'images', copied, total: objects.length }));
  for (const object of objects) {
    const download = await fetch(object.sourceUrl, { headers: storageHeaders(env.SOURCE_SERVICE_ROLE_KEY) });
    if (!download.ok) throw new Error('No se pudo descargar una imagen origen; los datos aún no se han copiado.');
    const destinationPath = object.path.split('/').map(encodeURIComponent).join('/');
    const upload = await fetch(`${env.DESTINATION_SUPABASE_URL}/storage/v1/object/${encodeURIComponent(object.bucket)}/${destinationPath}`, {
      method: 'POST', headers: { ...storageHeaders(env.DESTINATION_SERVICE_ROLE_KEY), 'x-upsert': 'true', 'Content-Type': download.headers.get('content-type') || 'application/octet-stream' },
      body: Buffer.from(await download.arrayBuffer()),
    });
    if (!upload.ok) throw new Error('No se pudo subir una imagen destino; los datos aún no se han copiado.');
    copied += 1;
    console.log(JSON.stringify({ phase: 'images', copied, total: objects.length }));
  }
}
async function verifyCopiedObjects(destination, objects) {
  const buckets = [...new Set(objects.map(object => object.bucket))];
  const result = await destination.query('select bucket_id, name from storage.objects where bucket_id = any($1::text[])', [buckets]);
  const existing = new Set(result.rows.map(row => `${row.bucket_id}/${row.name}`));
  if (objects.some(object => !existing.has(`${object.bucket}/${object.path}`))) {
    throw new Error('Faltan imágenes en el Storage destino; reanudación de datos cancelada.');
  }
}
function rewriteAssets(row) {
  const sourcePrefix = `${env.SOURCE_SUPABASE_URL}/storage/v1/object/public/`;
  const destinationPrefix = `${env.DESTINATION_SUPABASE_URL}/storage/v1/object/public/`;
  const copy = { ...row };
  for (const [field, value] of Object.entries(copy)) if (typeof value === 'string' && value.startsWith(sourcePrefix)) copy[field] = destinationPrefix + value.slice(sourcePrefix.length);
  return copy;
}
async function insertRows(destination, schema, table, rows) {
  if (!rows.length) return;
  const columns = schema.map(column => quote(column)).join(', ');
  const size = 50;
  for (let offset = 0; offset < rows.length; offset += size) {
    const batch = rows.slice(offset, offset + size);
    const values = []; const groups = batch.map((row, rowIndex) => `(${schema.map((_, columnIndex) => `$${rowIndex * schema.length + columnIndex + 1}`).join(', ')})`);
    for (const row of batch) for (const column of schema) values.push(row[column]);
    await destination.query(`insert into ${table} (${columns}) values ${groups.join(', ')}`, values);
  }
}
async function sourceRows(source, metadata, table) {
  const columns = tableColumns(metadata, table);
  const filter = table === 'tenants' ? 'id = $1'
    : table === 'imagenes_variante' ? 'variant_id in (select id from public.variantes_producto where tenant_id = $1)'
      : 'tenant_id = $1';
  return (await source.query(`select ${columns.map(quote).join(', ')} from public.${quote(table)} where ${filter}`, [tenant])).rows;
}

const source = clientFor('SOURCE');
const destination = clientFor('DESTINATION');
try {
  await source.connect(); await destination.connect();
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  // node-postgres processes one statement at a time per connection. Keep these
  // reads sequential so the preflight is deterministic on pooled connections.
  const sourceMeta = await publicMetadata(source);
  const destinationMeta = await publicMetadata(destination);
  const sourceUsersColumns = await authColumns(source, 'users');
  const destinationUsersColumns = await authColumns(destination, 'users');
  const sourceIdentityColumns = await authColumns(source, 'identities');
  const destinationIdentityColumns = await authColumns(destination, 'identities');
  const sourceContract = sourceMeta.columns.map(({ table_name, column_name, data_type, udt_name, is_nullable }) => ({ table_name, column_name, data_type, udt_name, is_nullable }));
  const destinationContract = destinationMeta.columns.map(({ table_name, column_name, data_type, udt_name, is_nullable }) => ({ table_name, column_name, data_type, udt_name, is_nullable }));
  if (!sameSet(sourceContract, destinationContract) || !sameSet(sourceUsersColumns, destinationUsersColumns) || !sameSet(sourceIdentityColumns, destinationIdentityColumns)) {
    throw new Error('Origen y destino no tienen la misma estructura; migración cancelada.');
  }
  const tables = tenantTables(sourceMeta);
  const destinationRows = await allDestinationRows(destination, tables);
  if (destinationRows !== 0) throw new Error('El destino contiene registros; migración cancelada para no mezclar datos.');
  const order = migrationOrder(tables, sourceMeta.foreignKeys);
  const counts = {};
  for (const table of tables) counts[table] = await tenantCount(source, table);
  const assets = await assetPlan(source, sourceMeta);
  const buckets = await bucketDefinitions(source, assets.objects);
  const profileIds = (await source.query('select id from public.user_profiles where tenant_id = $1 order by id', [tenant])).rows.map(row => row.id);
  const authUserSchema = sourceUsersColumns.map(column => column.column_name);
  const authIdentitySchema = sourceIdentityColumns.map(column => column.column_name);
  const authUsers = profileIds.length ? (await source.query(`select ${authUserSchema.map(quote).join(', ')} from auth.users where id = any($1::uuid[]) order by id`, [profileIds])).rows : [];
  const authIdentities = profileIds.length ? (await source.query(`select ${authIdentitySchema.map(quote).join(', ')} from auth.identities where user_id = any($1::uuid[]) order by user_id`, [profileIds])).rows : [];
  if (authUsers.length !== profileIds.length) throw new Error('Hay perfiles sin usuario Auth; migración cancelada.');
  const plan = { mode: execute ? 'EXECUTE' : 'DRY_RUN', tenant: 'Guayaberas Betel', publicTables: tables.length, records: Object.values(counts).reduce((sum, value) => sum + value, 0),
    authUsers: authUsers.length, authIdentities: authIdentities.length, imageReferences: assets.references, embeddedImages: assets.embedded, storageObjects: assets.objects.length, storageBuckets: buckets.length,
    order };
  console.log(JSON.stringify({ phase: 'plan', ...plan }));
  if (!execute) { await source.query('ROLLBACK'); process.exit(0); }

  // Assets are copied before database rows, so a failed image transfer cannot leave a partial tenant database.
  if (skipAssets) {
    await verifyCopiedObjects(destination, assets.objects);
    console.log(JSON.stringify({ phase: 'images', reused: assets.objects.length }));
  } else {
    await ensureBuckets(destination, buckets);
    await copyObjects(assets.objects);
  }
  await destination.query('BEGIN');
  try {
    await destination.query('alter table public.tenants disable trigger trg_initialize_tenant_defaults');
    await destination.query('alter table public.movimientos_inventario disable trigger trg_update_stock_on_movement');
    await insertRows(destination, authUserSchema, 'auth.users', authUsers);
    await insertRows(destination, authIdentitySchema, 'auth.identities', authIdentities);
    const tenantRows = (await sourceRows(source, sourceMeta, 'tenants')).map(rewriteAssets);
    await insertRows(destination, tableColumns(sourceMeta, 'tenants'), 'public.tenants', tenantRows);
    const profiles = (await sourceRows(source, sourceMeta, 'user_profiles')).map(rewriteAssets);
    await insertRows(destination, tableColumns(sourceMeta, 'user_profiles'), 'public.user_profiles', profiles);
    for (const table of order.filter(table => table !== 'tenants')) {
      const rows = (await sourceRows(source, sourceMeta, table)).map(rewriteAssets);
      await insertRows(destination, tableColumns(sourceMeta, table), `public.${quote(table)}`, rows);
    }
    for (const table of tables) {
      const actual = await tenantCount(destination, table);
      if (actual !== counts[table]) throw new Error(`La validación de cantidad falló en ${table}; importación revertida.`);
    }
    await destination.query('alter table public.movimientos_inventario enable trigger trg_update_stock_on_movement');
    await destination.query('alter table public.tenants enable trigger trg_initialize_tenant_defaults');
    await destination.query('NOTIFY pgrst, \'reload schema\'');
    await destination.query('COMMIT');
  } catch (error) {
    await destination.query('ROLLBACK').catch(() => {});
    throw error;
  }
  await source.query('ROLLBACK');
  console.log(JSON.stringify({ phase: 'complete', tenant: 'Guayaberas Betel', records: plan.records, storageObjects: plan.storageObjects, authUsers: plan.authUsers }));
} catch (error) {
  await source.query('ROLLBACK').catch(() => {});
  // Avoid raw connection errors because they can contain infrastructure details.
  console.log(JSON.stringify({ phase: 'failed', code: String(error.code || 'MIGRATION_STOPPED').replace(/[^A-Z0-9_]/g, '') || 'MIGRATION_STOPPED', message: String(error.message || 'Migración detenida.').replace(/[\r\n]/g, ' ') }));
  process.exitCode = 1;
} finally {
  await source.end().catch(() => {}); await destination.end().catch(() => {});
}
