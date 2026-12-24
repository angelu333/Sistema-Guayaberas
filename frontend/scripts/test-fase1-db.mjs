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
const db = new PGlite();
const sqlFile = (name) =>
  readFileSync(new URL("../../backend/supabase/" + name, import.meta.url), "utf8");

const dzibTenant = randomUUID();
const betelTenant = randomUUID();
const dzibAdmin = randomUUID();
const dzibUser2 = randomUUID();
const betelAdmin = randomUUID();

try {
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
  // 015 introduce las políticas previas (incluyendo cotizaciones_public_link_read).
  await db.exec(sqlFile("migrations/015_security_and_user_branches.sql"));
  await db.exec(sqlFile("migrations/034_fase1_seguridad_p0.sql"));

  await db.query(
    "INSERT INTO public.tenants(id,name,slug,phone,is_active) VALUES($1,'Guayaberas Dzib','guayaberas-dzib','9991111111',true),($2,'Guayaberas Betel','guayaberas-betel','9992222222',true)",
    [dzibTenant, betelTenant]
  );
  await db.query(
    "INSERT INTO auth.users(id) VALUES($1),($2),($3)",
    [dzibAdmin, dzibUser2, betelAdmin]
  );
  await db.query(
    "INSERT INTO public.user_profiles(id,tenant_id,full_name,role,is_active) VALUES($1,$2,'Admin Dzib','admin',true),($3,$4,'Admin Betel','admin',true)",
    [dzibAdmin, dzibTenant, betelAdmin, betelTenant]
  );

  const prodId = randomUUID();
  const varId = randomUUID();
  await db.query("INSERT INTO public.productos(id,tenant_id,name) VALUES($1,$2,'Guayabera Lino')", [
    prodId,
    dzibTenant,
  ]);
  await db.query(
    "INSERT INTO public.variantes_producto(id,tenant_id,product_id,sku,sale_price) VALUES($1,$2,$3,'DZIB-01',550)",
    [varId, dzibTenant, prodId]
  );

  const dzibQuoteId = randomUUID();
  const betelQuoteId = randomUUID();
  await db.query(
    "INSERT INTO public.cotizaciones(id,tenant_id,quote_number,client_name,client_phone,total_pieces,subtotal,total_amount) VALUES($1,$2,'COT-DZIB-1','Cliente Dzib','9990001111',2,1100,1100),($3,$4,'COT-BETEL-1','Cliente Betel','9990002222',1,800,800)",
    [dzibQuoteId, dzibTenant, betelQuoteId, betelTenant]
  );
  await db.query(
    "INSERT INTO public.detalle_cotizaciones(tenant_id,quote_id,variant_id,quantity,unit_price,final_unit_price,subtotal) VALUES($1,$2,$3,2,550,550,1100)",
    [dzibTenant, dzibQuoteId, varId]
  );

  // Otorgar uso de esquema public a anon y authenticated (como en Supabase)
  await db.exec(`
    GRANT USAGE ON SCHEMA public TO anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
  `);

  // 1. Verificar como ANON
  await db.exec("SET ROLE anon; SELECT set_config('request.jwt.claim.sub', '', false);");

  const anonQuotes = await db.query("SELECT id FROM public.cotizaciones");
  assert.equal(anonQuotes.rows.length, 0, "anon no debe poder listar cotizaciones");

  const anonDetails = await db.query("SELECT id FROM public.detalle_cotizaciones");
  assert.equal(anonDetails.rows.length, 0, "anon no debe poder listar detalle_cotizaciones");

  const publicQuoteRes = await db.query("SELECT public.get_public_quote($1) AS q", [dzibQuoteId]);
  const publicQuote = publicQuoteRes.rows[0]?.q;
  assert.ok(publicQuote, "get_public_quote debe devolver la cotización por UUID exacto");
  assert.equal(publicQuote.quote_number, "COT-DZIB-1");
  assert.equal(publicQuote.detalle_cotizaciones.length, 1);

  await assert.rejects(
    db.query("INSERT INTO public.tenants(name,slug) VALUES('Fake','fake-slug')"),
    /row-level security/i
  );
  await assert.rejects(
    db.query("INSERT INTO public.tenant_plans(tenant_id,plan_type,status) VALUES($1,'enterprise','active')", [dzibTenant]),
    /row-level security/i
  );
  await assert.rejects(
    db.query("INSERT INTO public.tenant_settings(tenant_id) VALUES($1)", [dzibTenant]),
    /row-level security/i
  );

  await db.exec("RESET ROLE;");

  // 2. Verificar aislamiento como authenticated (Dzib Admin)
  await db.exec(`SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '${dzibAdmin}', false);`);
  const dzibQuotes = await db.query("SELECT id, tenant_id FROM public.cotizaciones");
  assert.equal(dzibQuotes.rows.length, 1);
  assert.equal(dzibQuotes.rows[0].tenant_id, dzibTenant);

  await assert.rejects(
    db.query("INSERT INTO public.user_profiles(id,tenant_id,full_name,role) VALUES($1,$2,'Intruso','admin')", [
      dzibUser2,
      betelTenant,
    ]),
    /row-level security/i
  );

  await db.exec("RESET ROLE;");
  console.log("PASS: 034_fase1_seguridad_p0.sql validada en PGlite (anon bloqueado, get_public_quote OK, RLS altas OK).");
} finally {
  await db.close();
}
