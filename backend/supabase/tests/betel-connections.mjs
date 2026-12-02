// Read-only preflight. Never logs credentials or exports user records.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const env = Object.fromEntries(readFileSync('.env.migration-betel.local', 'utf8')
  .split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).map(l => {
    const i = l.indexOf('='); return [l.slice(0,i).trim(), l.slice(i+1).trim()];
  }));
const expected = {SOURCE:'rlelirltxjlawwacxaim',DESTINATION:'mqhqlvmyvhdecgzicsyg'};
const tenant = '98cb8d7c-202e-4cf0-857f-601abfe6b5ac';
let invalid = false;
for (const [side,ref] of Object.entries(expected)) {
  for (const field of ['DB_PASSWORD','SERVICE_ROLE_KEY']) {
    const value=env[`${side}_${field}`];
    if(!value || value.includes('[YOUR-PASSWORD]')) {console.log(`${side}: falta ${field} en archivo LOCAL`); invalid=true;}
  }
  if(env[`${side}_DB_USER`] !== `postgres.${ref}` || env[`${side}_SUPABASE_URL`] !== `https://${ref}.supabase.co`) {
    console.log(`${side}: identificadores de proyecto inesperados`); invalid=true;
  }
}
if(env.BETEL_TENANT_ID !== tenant) invalid=true;
if(invalid) process.exit(2);
const { Client } = require(process.argv[2]);
for (const side of Object.keys(expected)) {
  const certPath = `.migration-betel/${side.toLowerCase()}-ca.crt`;
  const ca = existsSync(certPath) ? readFileSync(certPath, 'utf8') : undefined;
  const c = new Client({host:env[`${side}_DB_HOST`],port:Number(env[`${side}_DB_PORT`]),
    user:env[`${side}_DB_USER`],password:env[`${side}_DB_PASSWORD`],database:env[`${side}_DB_NAME`],
    ssl:{rejectUnauthorized:true, ...(ca ? {ca} : {})},connectionTimeoutMillis:15000,statement_timeout:30000});
  try {
    await c.connect();
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables=(await c.query("select tablename from pg_tables where schemaname='public' order by tablename")).rows;
    let rows=0; const counts=[];
    for(const {tablename} of tables) {
      const quoted='"'+tablename.replaceAll('"','""')+'"';
      if(side==='DESTINATION') {
        const n=Number((await c.query(`select count(*) as n from public.${quoted}`)).rows[0].n);
        rows+=n;if(n)counts.push({table:tablename,rows:n});
      }
    }
    const profiles=await c.query('select count(*)::int as profiles, count(a.id)::int as auth_accounts from public.user_profiles p left join auth.users a on a.id=p.id where p.tenant_id=$1',[tenant]);
    const exists=await c.query('select count(*)::int as n from public.tenants where id=$1',[tenant]);
    console.log(JSON.stringify({side,connection:'OK',readOnly:true,publicTables:tables.length,betelTenants:exists.rows[0].n,...profiles.rows[0],...(side==='DESTINATION'?{totalPublicRows:rows,nonempty:counts}: {})}));
    await c.query('ROLLBACK');
  } catch(e) {
    // Whitelist categories only: raw errors may contain connection parameters.
    const code=String(e.code || 'UNKNOWN');
    console.log(JSON.stringify({side,connection:'FAILED',code:/^[A-Z0-9_]+$/.test(code)?code:'UNKNOWN'}));
    process.exitCode=1;
  } finally {await c.end().catch(()=>{});}
}
