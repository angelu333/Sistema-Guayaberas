// Read-only source/destination compatibility check for the Betel migration.
// It intentionally reports structure only; it never reads customer or user data.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require(process.argv[2]);
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8')
  .split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
    const separator = line.indexOf('=');
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
  }));

function clientFor(side) {
  const certPath = `.migration-betel/${side.toLowerCase()}-ca.crt`;
  const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
  return new Client({
    host: env[`${side}_DB_HOST`], port: Number(env[`${side}_DB_PORT`]),
    user: env[`${side}_DB_USER`], password: env[`${side}_DB_PASSWORD`],
    database: env[`${side}_DB_NAME`],
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    connectionTimeoutMillis: 15000, statement_timeout: 30000,
  });
}

async function readStructure(side) {
  const client = clientFor(side);
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const columns = await client.query(`select table_name, column_name, data_type, is_nullable, column_default
        from information_schema.columns where table_schema = 'public'
        order by table_name, ordinal_position`);
    const foreignKeys = await client.query(`select tc.table_name, tc.constraint_name, kcu.column_name,
          ccu.table_name as referenced_table, ccu.column_name as referenced_column
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
        join information_schema.constraint_column_usage ccu
          on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
        where tc.table_schema = 'public' and tc.constraint_type = 'FOREIGN KEY'
        order by tc.table_name, tc.constraint_name, kcu.ordinal_position`);
    const functions = await client.query(`select p.proname as name, pg_get_function_identity_arguments(p.oid) as arguments
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' order by p.proname, arguments`);
    const triggers = await client.query(`select event_object_table as table_name, trigger_name
        from information_schema.triggers where trigger_schema = 'public'
        order by event_object_table, trigger_name`);
    await client.query('ROLLBACK');
    const auth = {};
    for (const table of ['users', 'identities']) {
      auth[table] = (await client.query(`select table_name, column_name, data_type, udt_name, is_nullable, column_default
        from information_schema.columns where table_schema = 'auth' and table_name = $1 order by ordinal_position`, [table])).rows;
    }
    return { columns: columns.rows, foreignKeys: foreignKeys.rows, functions: functions.rows, triggers: triggers.rows, auth };
  } finally {
    await client.end().catch(() => {});
  }
}

function key(value) { return JSON.stringify(value); }
function difference(left, right) {
  const rightKeys = new Set(right.map(key));
  return left.filter(value => !rightKeys.has(key(value)));
}

try {
  const source = await readStructure('SOURCE');
  const destination = await readStructure('DESTINATION');
  const sourceColumnKeys = source.columns.map(({ table_name, column_name }) => ({ table_name, column_name }));
  const destinationColumnKeys = destination.columns.map(({ table_name, column_name }) => ({ table_name, column_name }));
  const sourceColumnDetails = source.columns.map(({ table_name, column_name, data_type, is_nullable }) => ({ table_name, column_name, data_type, is_nullable }));
  const destinationColumnDetails = destination.columns.map(({ table_name, column_name, data_type, is_nullable }) => ({ table_name, column_name, data_type, is_nullable }));
  const report = {
    readOnly: true,
    source: { columns: source.columns.length, foreignKeys: source.foreignKeys.length, functions: source.functions.length, triggers: source.triggers.length },
    destination: { columns: destination.columns.length, foreignKeys: destination.foreignKeys.length, functions: destination.functions.length, triggers: destination.triggers.length },
    missingColumnsInDestination: difference(sourceColumnKeys, destinationColumnKeys),
    unexpectedColumnsInDestination: difference(destinationColumnKeys, sourceColumnKeys),
    incompatibleColumns: [
      ...difference(sourceColumnDetails, destinationColumnDetails),
      ...difference(destinationColumnDetails, sourceColumnDetails),
    ],
    missingForeignKeysInDestination: difference(source.foreignKeys, destination.foreignKeys),
    missingFunctionsInDestination: difference(source.functions, destination.functions),
    missingTriggersInDestination: difference(source.triggers, destination.triggers),
    missingAuthUserColumnsInDestination: difference(source.auth.users, destination.auth.users),
    missingAuthIdentityColumnsInDestination: difference(source.auth.identities, destination.auth.identities),
    extraAuthUserColumnsInDestination: difference(destination.auth.users, source.auth.users),
    extraAuthIdentityColumnsInDestination: difference(destination.auth.identities, source.auth.identities),
  };
  report.compatible = Object.entries(report).filter(([name]) => name.startsWith('missing') || name.startsWith('extra') || name === 'incompatibleColumns')
    .every(([, value]) => value.length === 0);
  console.log(JSON.stringify(report));
  if (!report.compatible) process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ readOnly: true, compatible: false, errorCode: String(error.code || 'UNKNOWN').replace(/[^A-Z0-9_]/g, '') || 'UNKNOWN' }));
  process.exitCode = 1;
}
