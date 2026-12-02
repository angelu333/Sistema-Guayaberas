import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Install @electric-sql/pglite into a temporary directory and pass that path.
// This script never reads .env files or connects to a hosted database.
const root = process.argv[2];
if (!root) throw new Error("Indica la carpeta temporal que contiene node_modules/@electric-sql/pglite.");
const { PGlite } = await import(pathToFileURL(resolve(root,"node_modules/@electric-sql/pglite/dist/index.js")).href);
const db = new PGlite();
const sqlFile = (name) => readFileSync(new URL("../../backend/supabase/"+name,import.meta.url),"utf8");
const tenant = "11111111-1111-4111-8111-11111111be7e";
const realTenant = "98cb8d7c-202e-4cf0-857f-601abfe6b5ac";
const actualReport = process.argv[3]
  ? JSON.parse(readFileSync(process.argv[3], "utf8"))
  : null;
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      'SELECT nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
      'SELECT nullif(current_setting(''request.jwt.claim.role'',true),'''')';
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text);
  `);
  // gen_random_uuid is built into Postgres. These two optional extensions are
  // unrelated to checkout and aren't bundled in the temporary WASM runtime.
  await db.exec(sqlFile("schema_completo.sql").replace(/^CREATE EXTENSION.*$/gm,""));
  let existingCompanies = [];
  if (actualReport) {
    assert.equal(actualReport.find((row) => row.revision === "06_instalacion").detalle.betel_esperado_encontrado, true);
    const columns = actualReport.find((row) => row.revision === "02_columnas").detalle;
    const actualColumns = new Map(columns.map((column) => [
      column.table_name + "." + column.column_name, column.data_type,
    ]));
    const tables = [...new Set(columns.map((column) => column.table_name))];
    const localColumns = await db.query(
      "SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1)",
      [tables],
    );
    for (const column of localColumns.rows) {
      assert.equal(actualColumns.get(column.table_name + "." + column.column_name), column.data_type,
        "Revisar compatibilidad de " + column.table_name + "." + column.column_name);
    }
    for (const fn of actualReport.find((row) => row.revision === "04_funciones").detalle) {
      assert.ok(["initialize_tenant_defaults", "update_stock_on_movement"].includes(fn.proname));
      assert.ok(fn.definition.startsWith("CREATE OR REPLACE FUNCTION public." + fn.proname + "()"));
      await db.exec(fn.definition);
    }
    for (const company of actualReport.find((row) => row.revision === "01_empresas").detalle) {
      if (company.id !== realTenant) {
        await db.query("INSERT INTO public.tenants(id,name,slug,is_active) VALUES($1,$2,$3,$4)",
          [company.id,company.name,company.slug,company.is_active]);
      }
    }
    existingCompanies = (await db.query("SELECT id,name,slug,is_active FROM public.tenants ORDER BY id")).rows;
    console.log("OK · reported columns and original inventory/default functions");
  }
  await db.query("INSERT INTO public.tenants(id,name,slug) VALUES($1,'Betel real fixture','guayaberas-betel')",[realTenant]);
  const realProduct=randomUUID();
  const realVariant=randomUUID();
  await db.query("INSERT INTO public.productos(id,tenant_id,name) VALUES($1,$2,'Producto real fixture')",[realProduct,realTenant]);
  await db.query("INSERT INTO public.variantes_producto(id,tenant_id,product_id,sku,sale_price) VALUES($1,$2,$3,'REAL-FIXTURE',200)",[realVariant,realTenant,realProduct]);
  const realLocation=(await db.query("SELECT id FROM public.ubicaciones WHERE tenant_id=$1 LIMIT 1",[realTenant])).rows[0].id;
  await db.query("INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'ENTRADA',2)",[realTenant,realVariant,realLocation]);
  const snapshot = await db.query("SELECT row_to_json(t) AS tenant FROM public.tenants t WHERE id=$1",[realTenant]);
  const preflight=await db.query(sqlFile("betel_checkout_preflight.sql"));
  assert.equal(preflight.rows.length,6);
  assert.deepEqual(preflight.rows.find((row)=>row.revision==="06_instalacion").detalle,{
    checkout_instalado:false,tienda_ficticia_existe:false,betel_esperado_encontrado:true,
  });
  await db.exec(sqlFile("INSTALAR_BETEL_PRUEBAS.sql"));
  await db.exec(sqlFile("migrations/025_pos_atomico_betel_pruebas.sql"));
  await db.exec(sqlFile("migrations/026_conexion_mercado_pago_prueba.sql"));
  assert.deepEqual((await db.query("SELECT has_column_privilege('anon', 'public.checkout_test_installation', 'mp_test_credentials', 'SELECT') AS anonymous, has_column_privilege('authenticated', 'public.checkout_test_installation', 'mp_test_credentials', 'SELECT') AS signed_in")).rows[0], { anonymous: false, signed_in: false });
  assert.deepEqual((await db.query("SELECT row_to_json(t) AS tenant FROM public.tenants t WHERE id=$1",[realTenant])).rows,snapshot.rows);
  if (actualReport) {
    const retained = (await db.query(
      "SELECT id,name,slug,is_active FROM public.tenants WHERE id=ANY($1) ORDER BY id",
      [existingCompanies.map((company) => company.id)],
    )).rows;
    assert.deepEqual(retained, existingCompanies);
    console.log("OK · existing additional companies preserved");
  }

  const variants = await db.query("SELECT id,sku FROM public.variantes_producto WHERE tenant_id=$1 ORDER BY sku",[tenant]);
  const last = variants.rows.find((v)=>v.sku==="ULTIMA-PIEZA").id;
  const regular = variants.rows.find((v)=>v.sku==="PRUEBA-M").id;
  const installation = (await db.query("SELECT * FROM public.checkout_test_installation")).rows[0];
  const buyer = { name:"Comprador Ficticio",email:"comprador@example.com",phone:"9991234567",
    postalCode:"97000",state:"Yucatan",city:"Merida",neighborhood:"Centro",street:"Calle 60",exterior:"100",interior:"",references:"" };
  const reserve = (id,variant=last,qty=1,hash=id,b=buyer,expected=(variant===last?15000:10000)*qty+15000) =>
    db.query("SELECT (public.checkout_reserve($1,$2,$3,$4,$5)).*",
      [id,hash,JSON.stringify([{variantId:variant,quantity:qty}]),JSON.stringify(b),expected]);
  const orderId = randomUUID();
  const first = (await reserve(orderId)).rows[0];
  assert.equal(first.total_cents,30000); // Server price 150 + shipping 150.
  assert.equal((await reserve(orderId)).rows[0].id,orderId);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.checkout_reservations")).rows[0].n,1);
  await assert.rejects(reserve(randomUUID()),/Existencia insuficiente/);
  await assert.rejects(reserve(orderId,last,1,"changed"),/Pedido diferente/);
  await assert.rejects(reserve(randomUUID(),regular,1,randomUUID(),{...buyer,postalCode:"00000"}),/Envio no disponible/);
  const outsideVariant = realVariant;
  await assert.rejects(reserve(randomUUID(),outsideVariant),/query returned no rows/);
  await assert.rejects(reserve(randomUUID(),regular,1,randomUUID(),buyer,1),/precio o el envio cambiaron/);
  await assert.rejects(db.query("UPDATE public.existencias SET quantity=0 WHERE variant_id=$1",[last]),/reservadas/);
  await assert.rejects(db.query("DELETE FROM public.existencias WHERE variant_id=$1",[last]),/reservada/);
  await assert.rejects(db.query(`INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity)
    VALUES($1,$2,$3,'VENTA',1)`,[tenant,last,installation.location_id]),/reservadas/);
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[last])).rows[0].quantity,1);
  console.log("OK · separation, server pricing, retries, last piece, POS reservation");

  await db.query("UPDATE public.checkout_orders SET provider_id='ORDTSTLOCAL1' WHERE id=$1",[orderId]);
  const apply = (id,provider,status,date,webhook=false)=>db.query(
    "SELECT public.checkout_apply_payment($1,$2,$3,$4,$5)",[id,provider,status,date,webhook]);
  await assert.rejects(apply(orderId,"ORDTSTWRONG","paid","2026-11-21T10:00:00Z"),/Cobro diferente/);
  await apply(orderId,"ORDTSTLOCAL1","paid","2026-11-21T10:00:00Z");
  await apply(orderId,"ORDTSTLOCAL1","paid","2026-11-21T10:00:00Z",true);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.ventas WHERE tenant_id=$1",[tenant])).rows[0].n,1);
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[last])).rows[0].quantity,0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.checkout_reservations")).rows[0].n,0);
  assert.equal((await db.query("SELECT webhook_verified FROM public.checkout_orders WHERE id=$1",[orderId])).rows[0].webhook_verified,true);
  await apply(orderId,"ORDTSTLOCAL1","pending","2026-11-21T09:00:00Z");
  assert.equal((await db.query("SELECT status FROM public.checkout_orders WHERE id=$1",[orderId])).rows[0].status,"paid");
  await apply(orderId,"ORDTSTLOCAL1","refunded","2026-11-21T11:00:00Z");
  assert.equal((await db.query("SELECT status FROM public.ventas WHERE tenant_id=$1",[tenant])).rows[0].status,"refunded");
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[last])).rows[0].quantity,0);
  const rejectedId=randomUUID();
  await reserve(rejectedId,regular);
  await db.query("UPDATE public.checkout_orders SET provider_id='ORDTSTLOCAL2' WHERE id=$1",[rejectedId]);
  await apply(rejectedId,"ORDTSTLOCAL2","rejected","2026-11-21T11:00:00Z");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.checkout_reservations")).rows[0].n,0);
  await apply(rejectedId,"ORDTSTLOCAL2","paid","2026-11-21T12:00:00Z",true);
  assert.equal((await db.query("SELECT status FROM public.checkout_orders WHERE id=$1",[rejectedId])).rows[0].status,"review");
  console.log("OK · payment consistency, single sale, old events, refunds, late approval review");

  const adminId=randomUUID();
  await db.query("INSERT INTO auth.users(id) VALUES($1)",[adminId]);
  await db.query("INSERT INTO public.user_profiles(id,tenant_id,full_name,role) VALUES($1,$2,'Admin fixture','admin')",[adminId,tenant]);
  const reservedId=randomUUID();
  await reserve(reservedId,regular,10);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[adminId]);
  await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
  const pos=(variant=regular,amount=100)=>db.query(
    "SELECT public.checkout_complete_test_pos_sale($1,$2,$3,NULL,0,'POS fixture',NULL) AS sale",
    [adminId,JSON.stringify([{variantId:variant,quantity:1,unitPrice:100,discountPercent:0}]),JSON.stringify([{method:'cash',amount}])]);
  await assert.rejects(pos(),/reservadas/);
  await assert.rejects(pos(realVariant),/Producto no autorizado/);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.ventas WHERE tenant_id=$1",[tenant])).rows[0].n,1);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.detalle_ventas WHERE tenant_id=$1",[tenant])).rows[0].n,1);
  await db.query("UPDATE public.checkout_orders SET provider_id='ORDTSTPOS' WHERE id=$1",[reservedId]);
  await apply(reservedId,'ORDTSTPOS','rejected','2026-11-21T13:00:00Z');
  await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(pos(regular,1),/pagos no coinciden/);
  const posSale=(await pos()).rows[0].sale;
  assert.ok(posSale.saleId && posSale.ticketNumber);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[regular])).rows[0].quantity,9);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.pagos_venta WHERE sale_id=$1",[posSale.saleId])).rows[0].n,1);
  console.log("OK · atomic POS rollback, reserved stock, payment validation and successful sale");

  const profileId=randomUUID();
  await db.query("INSERT INTO auth.users(id) VALUES($1)",[profileId]);
  await db.query("INSERT INTO public.user_profiles(id,tenant_id,full_name,role) VALUES($1,$2,'Vendedor de prueba','seller')",[profileId,tenant]);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[profileId]);
  await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(db.query("UPDATE public.user_profiles SET role='admin' WHERE id=$1",[profileId]),/permisos/);
  await db.query("UPDATE public.user_profiles SET full_name='Nombre editado' WHERE id=$1",[profileId]);
  await assert.rejects(db.query("SELECT * FROM public.checkout_orders"),/permission denied/);
  await assert.rejects(db.query("UPDATE public.ventas SET status='cancelled' WHERE tenant_id=$1",[tenant]),/Pedidos y Mercado Pago/);
  await assert.rejects(db.query("UPDATE public.pagos_venta SET amount=1 WHERE tenant_id=$1",[tenant]),/Pedidos y Mercado Pago/);
  await assert.rejects(db.query("SELECT public.checkout_apply_payment($1,'ORDTSTLOCAL1','paid',now(),true)",[orderId]),/permission denied/);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  assert.equal((await db.query("SELECT role FROM public.user_profiles WHERE id=$1",[profileId])).rows[0].role,"seller");
  await db.query("INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'VENTA',1)",[realTenant,realVariant,realLocation]);
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[realVariant])).rows[0].quantity,1);
  assert.deepEqual((await db.query("SELECT row_to_json(t) AS tenant FROM public.tenants t WHERE id=$1",[realTenant])).rows,snapshot.rows);
  await db.exec("SET ROLE anon; SELECT set_config('request.jwt.claim.role','anon',false); SELECT set_config('request.jwt.claim.sub','',false)");
  assert.equal((await db.query("UPDATE public.tenants SET name='Tampered' WHERE id=$1 RETURNING id",[realTenant])).rows.length,0);
  assert.equal((await db.query("DELETE FROM public.tenants WHERE id=$1 RETURNING id",[realTenant])).rows.length,0);
  const signupTenant=randomUUID();
  await db.query("INSERT INTO public.tenants(id,name,slug) VALUES($1,'Registro fixture','registro-fixture')",[signupTenant]);
  await db.query("INSERT INTO public.tenant_settings(tenant_id) VALUES($1)",[signupTenant]);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  assert.deepEqual((await db.query("SELECT row_to_json(t) AS tenant FROM public.tenants t WHERE id=$1",[realTenant])).rows,snapshot.rows);
  console.log("OK · profile privileges and direct API isolation");
} finally {await db.close();}
