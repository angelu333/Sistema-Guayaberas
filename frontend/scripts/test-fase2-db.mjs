import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
if (!root) {
  throw new Error("Indica la carpeta que contiene node_modules/@electric-sql/pglite.");
}
const { PGlite } = await import(
  pathToFileURL(resolve(root, "node_modules/@electric-sql/pglite/dist/index.js")).href
);
const sqlFile = (name) =>
  readFileSync(new URL("../../backend/supabase/" + name, import.meta.url), "utf8");

async function setupBase(db) {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE SCHEMA storage;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      'SELECT nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
      'SELECT nullif(current_setting(''request.jwt.claim.role'',true),'''')';
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY, bucket_id text);
  `);
  await db.exec(sqlFile("schema_completo.sql").replace(/^CREATE EXTENSION.*$/gm, ""));
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
  `);
}

// =====================================================================
// Escenario A: Guayaberas Dzib (sin checkout_reservations)
// =====================================================================
{
  const db = new PGlite();
  try {
    await setupBase(db);
    await db.exec(sqlFile("migrations/035_fase2_integridad_p1.sql"));

    const dzibTenant = randomUUID();
    const dzibAdmin = randomUUID();
    const prodId = randomUUID();
    const varId = randomUUID();
    const loc1 = randomUUID();
    const loc2 = randomUUID();

    await db.query("INSERT INTO public.tenants(id,name,slug) VALUES($1,'Guayaberas Dzib','guayaberas-dzib')", [dzibTenant]);
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [dzibAdmin]);
    await db.query(
      "INSERT INTO public.ubicaciones(id,tenant_id,name,is_active) VALUES($1,$2,'Matriz',true),($3,$2,'Sucursal 2',true)",
      [loc1, dzibTenant, loc2]
    );
    await db.query(
      "INSERT INTO public.user_profiles(id,tenant_id,full_name,role,is_active) VALUES($1,$2,'Admin Dzib','admin',true)",
      [dzibAdmin, dzibTenant]
    );
    await db.query("INSERT INTO public.productos(id,tenant_id,name) VALUES($1,$2,'Guayabera Presidencial')", [
      prodId,
      dzibTenant,
    ]);
    await db.query(
      "INSERT INTO public.variantes_producto(id,tenant_id,product_id,sku,sale_price) VALUES($1,$2,$3,'DZ-01',600)",
      [varId, dzibTenant, prodId]
    );
    await db.query(
      "INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'ENTRADA',2)",
      [dzibTenant, varId, loc1]
    );

    await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${dzibAdmin}', false);`);

    // 1. Venta atómica de 1 pieza -> OK, stock baja a 1
    const saleRes = await db.query(
      "SELECT public.complete_pos_sale($1,$2::jsonb,$3::jsonb,NULL,0,'Venta Dzib',$4) AS res",
      [
        dzibAdmin,
        JSON.stringify([{ variantId: varId, quantity: 1, unitPrice: 600, discountPercent: 0 }]),
        JSON.stringify([{ method: "cash", amount: 600 }]),
        loc1,
      ]
    );
    assert.ok(saleRes.rows[0].res.saleId);
    assert.ok(saleRes.rows[0].res.ticketNumber);

    // 2. Venta de 2 piezas cuando solo queda 1 -> debe fallar y no dejar venta huérfana
    await assert.rejects(
      db.query("SELECT public.complete_pos_sale($1,$2::jsonb,$3::jsonb,NULL,0,'Exceso',$4)", [
        dzibAdmin,
        JSON.stringify([{ variantId: varId, quantity: 2, unitPrice: 600, discountPercent: 0 }]),
        JSON.stringify([{ method: "cash", amount: 1200 }]),
        loc1,
      ]),
      /Existencia insuficiente/
    );

    const salesCount = await db.query("SELECT count(*)::int AS c FROM public.ventas WHERE tenant_id=$1", [dzibTenant]);
    assert.equal(salesCount.rows[0].c, 1);

    // 3. Traspaso atómico de 1 pieza de Matriz a Sucursal 2 -> OK
    const trfRes = await db.query(
      "SELECT public.create_atomic_transfer($1,$2,$3,$4::jsonb,'Envio a sucursal') AS res",
      [dzibAdmin, loc1, loc2, JSON.stringify([{ variantId: varId, quantity: 1 }])]
    );
    assert.ok(trfRes.rows[0].res.transferId);

    const stockLoc1 = await db.query(
      "SELECT quantity FROM public.existencias WHERE variant_id=$1 AND location_id=$2",
      [varId, loc1]
    );
    const stockLoc2 = await db.query(
      "SELECT quantity FROM public.existencias WHERE variant_id=$1 AND location_id=$2",
      [varId, loc2]
    );
    assert.equal(stockLoc1.rows[0].quantity, 0);
    assert.equal(stockLoc2.rows[0].quantity, 1);

    // 4. Traspaso con origen en 0 -> rechazado atómicamente
    await assert.rejects(
      db.query("SELECT public.create_atomic_transfer($1,$2,$3,$4::jsonb,'Sin stock')", [
        dzibAdmin,
        loc1,
        loc2,
        JSON.stringify([{ variantId: varId, quantity: 1 }]),
      ]),
      /Existencia insuficiente/
    );

    await db.exec("RESET ROLE;");
    console.log("PASS Escenario A (Dzib): POS atómico y traspasos atómicos OK.");
  } finally {
    await db.close();
  }
}

// =====================================================================
// Escenario B: Betel (POS físico respeta checkout_reservations)
// =====================================================================
{
  const db = new PGlite();
  try {
    await setupBase(db);
    const betelTenant = "98cb8d7c-202e-4cf0-857f-601abfe6b5ac";
    const betelAdmin = randomUUID();
    const prodId = randomUUID();
    const varId = randomUUID();

    await db.query("INSERT INTO public.tenants(id,name,slug) VALUES($1,'Guayaberas Betel','guayaberas-betel')", [
      betelTenant,
    ]);
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [betelAdmin]);
    await db.query(
      "INSERT INTO public.user_profiles(id,tenant_id,full_name,role,is_active) VALUES($1,$2,'Admin Betel','admin',true)",
      [betelAdmin, betelTenant]
    );
    await db.query("INSERT INTO public.productos(id,tenant_id,name) VALUES($1,$2,'Guayabera Betel')", [
      prodId,
      betelTenant,
    ]);
    await db.query(
      "INSERT INTO public.variantes_producto(id,tenant_id,product_id,sku,sale_price) VALUES($1,$2,$3,'BT-01',500)",
      [varId, betelTenant, prodId]
    );

    const locId = (
      await db.query("SELECT id FROM public.ubicaciones WHERE tenant_id=$1 LIMIT 1", [betelTenant])
    ).rows[0].id;

    await db.query(
      "INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity) VALUES($1,$2,$3,'ENTRADA',1)",
      [betelTenant, varId, locId]
    );

    await db.exec(sqlFile("betel-pruebas/INSTALAR_BETEL_PRUEBAS.sql"));
    await db.exec(sqlFile("migrations/027_checkout_betel_produccion.sql"));
    await db.exec(sqlFile("migrations/035_fase2_integridad_p1.sql"));

    await db.query(
      "UPDATE public.checkout_live_installation SET location_id=$1, mp_live_credentials='enc', accepting_orders=true WHERE tenant_id=$2",
      [locId, betelTenant]
    );

    // Reservar la única pieza en checkout_reservations (compra web pendiente)
    const orderId = randomUUID();
    await db.query(
      "SELECT public.checkout_reserve_live($1,'hash-1',$2::jsonb,$3::jsonb,50000)",
      [
        orderId,
        JSON.stringify([{ variantId: varId, quantity: 1 }]),
        JSON.stringify({ postalCode: "97000" }),
      ]
    );

    // Intentar vender esa misma pieza en el POS físico -> debe rechazarse por apartado web
    await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${betelAdmin}', false);`);
    await assert.rejects(
      db.query("SELECT public.checkout_complete_live_pos_sale($1,$2::jsonb,$3::jsonb,NULL,0,'POS',$4)", [
        betelAdmin,
        JSON.stringify([{ variantId: varId, quantity: 1, unitPrice: 500, discountPercent: 0 }]),
        JSON.stringify([{ method: "cash", amount: 500 }]),
        locId,
      ]),
      /Existencia insuficiente/
    );
    await db.exec("RESET ROLE;");
    console.log("PASS Escenario B (Betel): checkout_reservations bloquea sobreventa en POS físico.");
  } finally {
    await db.close();
  }
}
