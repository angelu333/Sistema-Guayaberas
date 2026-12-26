import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { calculateSaleTotals, getSaleAdjustmentPercent } from "../src/lib/pos/sale-totals.ts";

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
  const preflight=await db.query(sqlFile("betel-pruebas/betel_checkout_preflight.sql"));
  assert.equal(preflight.rows.length,6);
  assert.deepEqual(preflight.rows.find((row)=>row.revision==="06_instalacion").detalle,{
    checkout_instalado:false,tienda_ficticia_existe:false,betel_esperado_encontrado:true,
  });
  await db.exec(sqlFile("betel-pruebas/INSTALAR_BETEL_PRUEBAS.sql"));
  await db.exec(sqlFile("migrations/025_pos_atomico_betel_pruebas.sql"));
  await db.exec(sqlFile("migrations/026_conexion_mercado_pago_prueba.sql"));
  await db.exec(sqlFile("migrations/027_checkout_betel_produccion.sql"));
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

  const liveSettings = (await db.query("SELECT * FROM public.checkout_live_installation")).rows[0];
  assert.equal(liveSettings.tenant_id, realTenant);
  assert.equal(liveSettings.accepting_orders, false);
  assert.equal(liveSettings.location_id, null);
  const reserveLive = (id, variant = realVariant, postalCode = "44100") => db.query(
    "SELECT (public.checkout_reserve_live($1,$2,$3,$4,$5)).*",
    [id,id,JSON.stringify([{variantId:variant,quantity:1}]),JSON.stringify({ ...buyer, postalCode }),20000]);
  await assert.rejects(reserveLive(randomUUID()), /Sucursal de envio no disponible/);
  await assert.rejects(db.query("UPDATE public.checkout_live_installation SET accepting_orders=true"), /check constraint/);
  await db.query("UPDATE public.checkout_live_installation SET accepting_orders=true, location_id=$1, mp_live_credentials='encrypted-fixture'",[realLocation]);
  await assert.rejects(reserveLive(orderId),/Pedido diferente/);
  await assert.rejects(reserveLive(randomUUID(),regular),/query returned no rows/);
  await assert.rejects(reserveLive(randomUUID(),realVariant,"4410"),/Envio no disponible/);
  const rejectedLiveId = randomUUID();
  await reserveLive(rejectedLiveId,realVariant,"22000");
  await db.query("UPDATE public.checkout_orders SET provider_id='ORD01LIVEREJECTED' WHERE id=$1",[rejectedLiveId]);
  await apply(rejectedLiveId,"ORD01LIVEREJECTED","rejected","2026-12-02T11:00:00Z",true);
  const liveId=randomUUID();
  await reserveLive(liveId);
  await assert.rejects(reserveLive(randomUUID()),/Existencia insuficiente/);
  await assert.rejects(reserve(liveId,last,1,liveId),/Pedido diferente/);
  const liveSeller=randomUUID();
  await db.query("INSERT INTO auth.users(id) VALUES($1)",[liveSeller]);
  await db.query("INSERT INTO public.user_profiles(id,tenant_id,location_id,full_name,role) VALUES($1,$2,$3,'Vendedor fixture','seller')",[liveSeller,realTenant,realLocation]);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[liveSeller]);
  await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(db.query("SELECT mp_live_credentials FROM public.checkout_live_installation"),/permission denied/);
  await assert.rejects(db.query("INSERT INTO public.ventas(tenant_id,ticket_number,total) VALUES($1,'STALLED-POS',200)",[realTenant]),/Actualiza el sistema/);
  await assert.rejects(db.query("SELECT public.checkout_complete_live_pos_sale($1,$2,$3,NULL,0,'POS fixture',NULL)",
    [liveSeller,JSON.stringify([{variantId:realVariant,quantity:1,unitPrice:200,discountPercent:0}]),JSON.stringify([{method:"cash",amount:200}])]),/reservadas/);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  await db.query("UPDATE public.checkout_orders SET provider_id='ORD01LIVEFIXTURE' WHERE id=$1",[liveId]);
  await db.query("UPDATE public.checkout_live_installation SET accepting_orders=false");
  await apply(liveId,"ORD01LIVEFIXTURE","paid","2026-12-02T12:00:00Z",true);
  await apply(liveId,"ORD01LIVEFIXTURE","paid","2026-12-02T12:00:01Z",true);
  const liveSale=(await db.query("SELECT notes,total FROM public.ventas WHERE tenant_id=$1",[realTenant])).rows;
  assert.deepEqual(liveSale,[{notes:"Catálogo · Mercado Pago",total:"200.00"}]);
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[realVariant])).rows[0].quantity,0);
  await assert.rejects(reserveLive(randomUUID()),/Envio no disponible/);
  // A cashier without a fixed branch keeps the existing first-branch fallback.
  await db.query("UPDATE public.user_profiles SET location_id=NULL WHERE id=$1",[liveSeller]);
  await db.query("INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'ENTRADA',1)",
    [realTenant,realVariant,realLocation]);
  await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
  const livePosSale = (await db.query("SELECT public.checkout_complete_live_pos_sale($1,$2,$3,NULL,0,'POS fixture',NULL) AS sale",
    [liveSeller,JSON.stringify([{variantId:realVariant,quantity:1,unitPrice:200,discountPercent:0}]),JSON.stringify([{method:"cash",amount:200}])])).rows[0].sale;
  assert.ok(livePosSale.saleId);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  assert.equal((await db.query("SELECT location_id FROM public.ventas WHERE id=$1",[livePosSale.saleId])).rows[0].location_id,realLocation);
  console.log("OK · live checkout disabled by default, tenant isolation, real stock reservation, atomic POS, one sale while paused");

  const avaris="37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06";
  await db.query("INSERT INTO public.tenants(id,name,slug) VALUES($1,'Avaris fixture','avaris-moda-atemporal')",[avaris]);
  const avarisLocation=(await db.query("SELECT id FROM public.ubicaciones WHERE tenant_id=$1 LIMIT 1",[avaris])).rows[0].id;
  const avarisProduct=randomUUID(), avarisVariant=randomUUID();
  await db.query("INSERT INTO public.productos(id,tenant_id,name) VALUES($1,$2,'Avaris fixture')",[avarisProduct,avaris]);
  await db.query("INSERT INTO public.variantes_producto(id,tenant_id,product_id,sku,sale_price) VALUES($1,$2,$3,'AVARIS-FIXTURE',200)",[avarisVariant,avaris,avarisProduct]);
  await db.query("INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'ENTRADA',1)",
    [avaris,avarisVariant,avarisLocation]);
  const betelBefore=(await db.query("SELECT * FROM public.checkout_live_installation WHERE tenant_id=$1",[realTenant])).rows[0];
  await db.exec(sqlFile("migrations/028_checkout_avaris_produccion.sql"));
  await db.exec(sqlFile("migrations/028_checkout_avaris_produccion.sql"));
  assert.deepEqual((await db.query("SELECT * FROM public.checkout_live_installation WHERE tenant_id=$1",[realTenant])).rows[0],betelBefore);
  const avarisConfig=(await db.query("SELECT accepting_orders,location_id,mp_live_credentials FROM public.checkout_live_installation WHERE tenant_id=$1",[avaris])).rows[0];
  assert.deepEqual(avarisConfig,{accepting_orders:false,location_id:null,mp_live_credentials:null});
  const reserveAvaris=(id,variant=avarisVariant)=>db.query("SELECT (public.checkout_reserve_avaris($1,$2,$3,$4,$5)).*",
    [id,id,JSON.stringify([{variantId:variant,quantity:1}]),JSON.stringify({...buyer,postalCode:"64000"}),22500]);
  await db.query("UPDATE public.checkout_live_installation SET accepting_orders=true,location_id=$1,shipping_cents=2500,mp_live_credentials='avaris-fixture' WHERE tenant_id=$2",
    [avarisLocation,avaris]);
  await assert.rejects(reserveAvaris(liveId),/Pedido diferente/);
  await assert.rejects(reserveAvaris(randomUUID(),realVariant),/query returned no rows/);
  const avarisOrder=randomUUID();
  assert.equal((await reserveAvaris(avarisOrder)).rows[0].tenant_id,avaris);
  await assert.rejects(reserveAvaris(randomUUID()),/Existencia insuficiente/);
  const avarisSeller=randomUUID();
  await db.query("INSERT INTO auth.users(id) VALUES($1)",[avarisSeller]);
  await db.query("INSERT INTO public.user_profiles(id,tenant_id,location_id,full_name,role) VALUES($1,$2,$3,'Caja Avaris fixture','seller')",
    [avarisSeller,avaris,avarisLocation]);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[avarisSeller]);
  await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(db.query("SELECT public.checkout_complete_live_pos_sale($1,$2,$3,NULL,0,'POS Avaris',NULL)",
    [avarisSeller,JSON.stringify([{variantId:avarisVariant,quantity:1,unitPrice:200,discountPercent:0}]),JSON.stringify([{method:"cash",amount:200}])]),/reservadas/);
  await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
  await db.query("UPDATE public.checkout_orders SET provider_id='ORDAVARISFIXTURE' WHERE id=$1",[avarisOrder]);
  await apply(avarisOrder,"ORDAVARISFIXTURE","paid","2026-12-03T12:00:00Z",true);
  await apply(avarisOrder,"ORDAVARISFIXTURE","paid","2026-12-03T12:01:00Z",true);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.ventas WHERE tenant_id=$1",[avaris])).rows[0].n,1);
  assert.equal((await db.query("SELECT quantity FROM public.existencias WHERE variant_id=$1",[avarisVariant])).rows[0].quantity,0);
  assert.deepEqual((await db.query("SELECT * FROM public.checkout_live_installation WHERE tenant_id=$1",[realTenant])).rows[0],betelBefore);
  console.log("OK · Avaris uses its own disabled-by-default configuration, POS, inventory and sales");

  const otherAvarisLocation = randomUUID();
  await db.query("INSERT INTO public.ubicaciones(id,tenant_id,name) VALUES($1,$2,'Sucursal de ajuste fixture')",
    [otherAvarisLocation,avaris]);
  const moveAvarisStock = (location, type, quantity) => db.query(
    "INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity,user_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING quantity_before,quantity_after",
    [avaris,avarisVariant,location,type,quantity,avarisSeller]);
  assert.deepEqual((await moveAvarisStock(avarisLocation,"ENTRADA",5)).rows[0], {quantity_before:0,quantity_after:5});
  assert.deepEqual((await moveAvarisStock(otherAvarisLocation,"ENTRADA",2)).rows[0], {quantity_before:0,quantity_after:2});
  assert.deepEqual((await moveAvarisStock(avarisLocation,"ENTRADA",3)).rows[0], {quantity_before:5,quantity_after:8});

  async function sellAvarisAtCounter(unitPrice, lineDiscount, customerDiscount, finalTotal, expected) {
    const items = [{variantId:avarisVariant,quantity:1,unitPrice,discountPercent:lineDiscount}];
    const totals = calculateSaleTotals(items,customerDiscount,finalTotal);
    assert.deepEqual(totals,expected);
    const discount = getSaleAdjustmentPercent(items,totals.total);
    await db.exec("SET ROLE authenticated; SELECT set_config('request.jwt.claim.role','authenticated',false)");
    const {sale} = (await db.query("SELECT public.checkout_complete_live_pos_sale($1,$2,$3,NULL,$4,'POS adjustment fixture',$5) AS sale",
      [avarisSeller,JSON.stringify(items),JSON.stringify([{method:"cash",amount:totals.total}]),discount,avarisLocation])).rows[0];
    await db.exec("RESET ROLE; SELECT set_config('request.jwt.claim.role','',false)");
    const actual = (await db.query("SELECT v.subtotal::float8 AS subtotal,v.discount_amount::float8 AS discount,v.total::float8 AS total,p.amount::float8 AS paid FROM public.ventas v JOIN public.pagos_venta p ON p.sale_id=v.id WHERE v.id=$1",[sale.saleId])).rows[0];
    assert.deepEqual(actual,{subtotal:expected.subtotal,discount:expected.discountAmount,total:expected.total,paid:expected.total});
  }
  await sellAvarisAtCounter(780,0,15,700,{subtotal:780,discountAmount:80,total:700});
  await sellAvarisAtCounter(780,0,15,undefined,{subtotal:780,discountAmount:117,total:663});
  await sellAvarisAtCounter(99.99,50,20,45.01,{subtotal:50,discountAmount:4.99,total:45.01});
  await sellAvarisAtCounter(10.05,0,10,undefined,{subtotal:10.05,discountAmount:1,total:9.05});
  const getVariantStock = async (location) => (await db.query(
    "SELECT quantity FROM public.existencias WHERE tenant_id=$1 AND variant_id=$2 AND location_id=$3",
    [avaris,avarisVariant,location])).rows[0].quantity;
  assert.equal(await getVariantStock(avarisLocation),4);
  assert.equal(await getVariantStock(otherAvarisLocation),2);
  await moveAvarisStock(avarisLocation,"AJUSTE",0);
  assert.equal(await getVariantStock(avarisLocation),0);
  assert.equal(await getVariantStock(otherAvarisLocation),2);
  console.log("OK · exact POS overrides, automatic discounts and location-specific inventory increases");

  await db.exec(sqlFile("migrations/029_avaris_order_emails.sql"));
  const claimEmails = () => db.query("SELECT * FROM public.claim_avaris_checkout_emails()");
  const emailRows = () => db.query("SELECT order_id,event,state FROM public.checkout_email_jobs ORDER BY event");
  const setShipment = (id, fulfillment, carrier, tracking) => db.query(
    "UPDATE public.checkout_orders SET fulfillment=$2,carrier=$3,tracking=$4 WHERE id=$1",
    [id,fulfillment,carrier,tracking]);
  await setShipment(avarisOrder,"shipped","Estafeta","0000000012345678901234");
  assert.equal((await emailRows()).rows.length,0);
  assert.equal((await claimEmails()).rows.length,0);
  await db.query("UPDATE public.checkout_live_installation SET email_notifications_enabled=true WHERE tenant_id=$1",[avaris]);
  await db.query("INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'ENTRADA',1)",
    [avaris,avarisVariant,avarisLocation]);
  const rejectedEmailOrder=randomUUID();
  await reserveAvaris(rejectedEmailOrder);
  await db.query("UPDATE public.checkout_orders SET provider_id='ORDAVARISEMAILREJECTED' WHERE id=$1",[rejectedEmailOrder]);
  assert.equal((await emailRows()).rows.length,0);
  await apply(rejectedEmailOrder,"ORDAVARISEMAILREJECTED","rejected","2026-12-04T12:00:00Z",true);
  assert.equal((await emailRows()).rows.length,0);
  const emailOrder=randomUUID();
  await reserveAvaris(emailOrder);
  await db.exec("SET ROLE service_role");
  await db.query("UPDATE public.checkout_orders SET provider_id='ORDAVARISEMAILPAID' WHERE id=$1",[emailOrder]);
  await apply(emailOrder,"ORDAVARISEMAILPAID","paid","2026-12-04T12:01:00Z",false);
  await apply(emailOrder,"ORDAVARISEMAILPAID","paid","2026-12-04T12:01:00Z",true);
  await setShipment(emailOrder,"shipped","Estafeta","0000000012345678901234");
  await setShipment(emailOrder,"shipped","Estafeta","0000000012345678901234");
  await setShipment(emailOrder,"delivered","Estafeta","0000000012345678901234");
  await setShipment(liveId,"shipped","Estafeta","0000000012345678901234");
  assert.deepEqual((await emailRows()).rows,[
    {order_id:emailOrder,event:"order_shipped",state:"pending"},
    {order_id:emailOrder,event:"purchase_confirmed",state:"pending"},
  ]);

  await db.exec("RESET ROLE; SET ROLE authenticated");
  await assert.rejects(emailRows(),/permission denied/);
  await assert.rejects(claimEmails(),/permission denied/);
  await db.exec("RESET ROLE; SET ROLE service_role");
  const purchaseEmail = (await claimEmails()).rows[0];
  assert.equal(purchaseEmail.event,"purchase_confirmed");
  assert.equal(purchaseEmail.attempts,1);
  assert.equal((await claimEmails()).rows.length,0);
  await db.query("UPDATE public.checkout_email_jobs SET lease_until=now()-interval '1 second' WHERE id=$1",[purchaseEmail.id]);
  const retryEmail = (await claimEmails()).rows[0];
  assert.equal(retryEmail.id,purchaseEmail.id);
  assert.equal(retryEmail.attempts,2);
  assert.notEqual(retryEmail.lease_token,purchaseEmail.lease_token);
  await db.query("UPDATE public.checkout_email_jobs SET state='sent' WHERE id=$1",[purchaseEmail.id]);
  const shipmentEmail = (await claimEmails()).rows[0];
  assert.equal(shipmentEmail.event,"order_shipped");
  await db.query("UPDATE public.checkout_email_jobs SET lease_until=NULL,first_attempt_at=now()-interval '24 hours' WHERE id=$1",[shipmentEmail.id]);
  assert.equal((await claimEmails()).rows.length,0);
  assert.equal((await emailRows()).rows[0].state,"failed");
  await db.exec("RESET ROLE");
  console.log("OK · Avaris queues each email once, respects activation, orders the notices and limits retries");

  await db.exec(sqlFile("migrations/030_avaris_gmail_and_payment_disconnect.sql"));
  await db.exec("SET ROLE service_role");
  const disconnect = async (id) => (await db.query("SELECT public.checkout_disconnect_mercado_pago($1) AS done",[id])).rows[0].done;
  assert.equal(await disconnect(avaris),false);
  assert.equal((await db.query("SELECT mp_live_credentials FROM public.checkout_live_installation WHERE tenant_id=$1",[avaris])).rows[0].mp_live_credentials,"avaris-fixture");
  await setShipment(avarisOrder,"delivered","Estafeta","0000000012345678901234");
  assert.equal(await disconnect(avaris),true);
  assert.deepEqual((await db.query("SELECT accepting_orders,mp_live_credentials FROM public.checkout_live_installation WHERE tenant_id=$1",[avaris])).rows[0],
    {accepting_orders:false,mp_live_credentials:null});
  assert.equal((await emailRows()).rows.length,2);
  assert.equal((await db.query("SELECT gmail_address FROM public.checkout_live_installation WHERE tenant_id=$1",[avaris])).rows[0].gmail_address,null);
  await db.exec("RESET ROLE");
  console.log("OK · Mercado Pago unlink guards open orders and preserves order and email history");
} finally {await db.close();}
