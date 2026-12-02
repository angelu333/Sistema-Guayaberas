// Applies only the reviewed, idempotent updated_at repair to the empty Betel destination.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Client } = require(process.argv[2]);
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8')
  .split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
    const at = line.indexOf('='); return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
  }));
const expectedRef = 'mqhqlvmyvhdecgzicsyg';
if (env.DESTINATION_DB_USER !== `postgres.${expectedRef}` || env.DESTINATION_SUPABASE_URL !== `https://${expectedRef}.supabase.co`) {
  throw new Error('El archivo local no apunta al destino de Betel esperado.');
}
const certPath = '.migration-betel/destination-ca.crt';
const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
const client = new Client({
  host: env.DESTINATION_DB_HOST, port: Number(env.DESTINATION_DB_PORT), user: env.DESTINATION_DB_USER,
  password: env.DESTINATION_DB_PASSWORD, database: env.DESTINATION_DB_NAME,
  ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) }, connectionTimeoutMillis: 15000, statement_timeout: 30000,
});
try {
  await client.connect();
  const tables = (await client.query("select tablename from pg_tables where schemaname = 'public' order by tablename")).rows;
  let totalRows = 0;
  for (const { tablename } of tables) {
    const name = `"${tablename.replaceAll('"', '""')}"`;
    totalRows += Number((await client.query(`select count(*) as n from public.${name}`)).rows[0].n);
  }
  if (totalRows !== 0) throw new Error('El destino ya no está vacío; reparación cancelada.');
  const sql = readFileSync('backend/supabase/migrations/018_reparar_triggers_updated_at.sql', 'utf8');
  await client.query(sql);
  console.log(JSON.stringify({ destination: expectedRef, applied: '018_reparar_triggers_updated_at.sql', previousPublicRows: totalRows }));
} finally {
  await client.end().catch(() => {});
}
