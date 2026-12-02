// Run: node backend/supabase/tests/schema-smoke.mjs <absolute path to pglite/dist/index.js>
// PostgreSQL WASM, disposable in-memory database. Never connects to Supabase.
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
process.on('uncaughtException', e => { console.error('FAIL:', e.message, 'SQL position:', e.position, 'Detail:', e.detail); process.exit(1); });
const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const root = new URL('../', import.meta.url);
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects(id uuid, bucket_id text, name text);
`);
// These Supabase extensions are not bundled in PGlite. gen_random_uuid is built in.
const schema = readFileSync(new URL('schema_completo.sql', root), 'utf8')
  .replace(/CREATE EXTENSION IF NOT EXISTS "(?:uuid-ossp|pgcrypto)";/g, '');
await db.exec(schema);
console.log('PASS: complete schema installs in PostgreSQL');

// Contract: current module migrations must not lose columns in the fresh schema.
for (const file of readdirSync(new URL('migrations/', root)).filter(f => /^(005|006|008|009|010|011|012|014)_/.test(f))) {
  const sql = readFileSync(new URL('migrations/' + file, root), 'utf8');
  for (const match of sql.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+) \(([\s\S]*?)\n\);/g)) {
    const columns = [...match[2].matchAll(/^\s*(\w+)\s+(?:UUID|TEXT|NUMERIC|INTEGER|BOOLEAN|TIMESTAMPTZ|JSONB)\b/gmi)].map(m => m[1]);
    const actual = await db.query('select column_name from information_schema.columns where table_schema=$1 and table_name=$2', ['public', match[1]]);
    for (const col of columns) assert(actual.rows.some(r => r.column_name === col), `${match[1]}.${col} missing`);
  }
}
console.log('PASS: column contracts for sales, quotes, workshop, purchases, inputs, audit and images');

const tenant = '10000000-0000-0000-0000-000000000001';
const user = '20000000-0000-0000-0000-000000000001';
await db.exec(`
  INSERT INTO auth.users VALUES ('${user}');
  INSERT INTO public.tenants(id,name,slug) VALUES ('${tenant}','Test','test');
  INSERT INTO public.user_profiles(id,tenant_id,full_name,role) VALUES ('${user}','${tenant}','Tester','admin');
  SELECT set_config('request.jwt.claim.sub','${user}',false);
  SET ROLE authenticated;
`);
const one = async (sql, args=[]) => (await db.query(sql,args)).rows[0];
const location = (await one('select id from ubicaciones where tenant_id=$1',[tenant])).id;
const product = (await one('insert into productos(tenant_id,name) values ($1,$2) returning id',[tenant,'Test shirt'])).id;
const variant = (await one('insert into variantes_producto(tenant_id,product_id,sku,sale_price) values ($1,$2,$3,10) returning id',[tenant,product,'TEST'])).id;
await db.query("insert into movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) values ($1,$2,$3,'ENTRADA',10)",[tenant,variant,location]);
const tickets = new Set();
for (const method of ['cash','card','transfer']) {
  const ticket = (await one('select generate_ticket_number($1) as ticket',[tenant])).ticket;
  assert(!tickets.has(ticket)); tickets.add(ticket);
  const sale = (await one("insert into ventas(tenant_id,ticket_number,seller_id,location_id,subtotal,discount_amount,total,status) values ($1,$2,$3,$4,10,0,10,'completed') returning id",[tenant,ticket,user,location])).id;
  await db.query('insert into detalle_ventas(tenant_id,sale_id,variant_id,quantity,unit_price,discount_pct,subtotal) values ($1,$2,$3,1,10,0,10)',[tenant,sale,variant]);
  await db.query('insert into pagos_venta(tenant_id,sale_id,method,amount) values ($1,$2,$3,10)',[tenant,sale,method]);
  await db.query("insert into movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) values ($1,$2,$3,'VENTA',1)",[tenant,variant,location]);
}
assert.equal((await one('select quantity from existencias where variant_id=$1',[variant])).quantity,7);
assert.equal((await one('select count(*)::int as n from pagos_venta')).n,3);
const quote = (await one("insert into cotizaciones(tenant_id,quote_number,client_name,total_pieces,total_amount) values ($1,'COT-TEST','Client',1,10) returning id",[tenant])).id;
await db.query('insert into detalle_cotizaciones(tenant_id,quote_id,variant_id,quantity,unit_price,discount_percent,final_unit_price,subtotal) values ($1,$2,$3,1,10,0,10,10)',[tenant,quote,variant]);
await db.query("update cotizaciones set status='converted' where id=$1",[quote]);
assert.equal((await one('select status from cotizaciones where id=$1',[quote])).status,'converted');
console.log('PASS: authenticated cash/card/transfer sales, payments, stock 10→7, quote creation and converted status');
const supplier = (await one("insert into proveedores(tenant_id,name,contact_name,type) values ($1,'Supplier','Contact','telas') returning id",[tenant])).id;
const input = (await one("insert into insumos(tenant_id,name,category,unit,current_stock,cost_per_unit,supplier_id) values ($1,'Cloth','tela','metros',20,5,$2) returning id",[tenant,supplier])).id;
await db.query('insert into recetas_produccion(tenant_id,product_id,insumo_id,quantity_needed) values ($1,$2,$3,2)',[tenant,product,input]);
const stage = (await one("insert into etapas_produccion(tenant_id,name,is_final) values ($1,'Final',true) returning id",[tenant])).id;
await db.query("insert into ordenes_produccion(tenant_id,order_number,variant_id,current_stage_id,target_quantity,target_location_id,created_by) values ($1,'OP-TEST',$2,$3,2,$4,$5)",[tenant,variant,stage,location,user]);
const purchase = (await one("insert into compras(tenant_id,order_number,supplier_id,total_cost,created_by) values ($1,'COMP-TEST',$2,10,$3) returning id",[tenant,supplier,user])).id;
await db.query('insert into detalle_compras(tenant_id,purchase_id,variant_id,quantity,unit_cost,location_id) values ($1,$2,$3,1,10,$4)',[tenant,purchase,variant,location]);
await db.query("insert into auditoria(tenant_id,entity,action,details,user_id) values ($1,'VENTA','CREAR','Test',$2)",[tenant,user]);
assert.match((await one('select generate_transfer_folio($1) as folio',[tenant])).folio,/^TRF-/);
console.log('PASS: purchases, production, supplies, recipes, audit and transfer folio');
// A different authenticated tenant cannot see the test tenant's sales or payments.
await db.exec(`RESET ROLE;
INSERT INTO auth.users VALUES ('20000000-0000-0000-0000-000000000002');
INSERT INTO tenants(id,name,slug) VALUES ('10000000-0000-0000-0000-000000000002','Other','other');
INSERT INTO user_profiles(id,tenant_id,full_name,role) VALUES ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','Other','admin');
SELECT set_config('request.jwt.claim.sub','20000000-0000-0000-0000-000000000002',false);
SET ROLE authenticated;`);
assert.equal((await one('select count(*)::int as n from ventas')).n,0);
assert.equal((await one('select count(*)::int as n from pagos_venta')).n,0);
await assert.rejects(() => db.query('select generate_ticket_number($1)',[tenant]));
console.log('PASS: other tenant cannot read sales/payments or generate tickets for first tenant');
await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false); SET ROLE authenticated;");
assert.equal((await one('select count(*)::int as n from ventas')).n,0);
assert.equal((await one('select count(*)::int as n from pagos_venta')).n,0);
await assert.rejects(() => db.query('select generate_ticket_number($1)',[tenant]));
console.log('PASS: session without tenant cannot read sales/payments or generate tickets');
await db.exec('RESET ROLE');
await assert.rejects(() => db.exec(schema), /Instalación cancelada/);
await db.exec('ROLLBACK');
console.log('PASS: reinstall on occupied database rejected without dropping data');
await db.close();
