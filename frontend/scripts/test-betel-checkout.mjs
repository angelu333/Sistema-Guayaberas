import assert from "node:assert/strict";
import { createHmac,randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { test } from "node:test";
import ts from "typescript";

const require=createRequire(import.meta.url);
const {NextRequest}=require("next/server");
function load(path,imports={}){
  const source=readFileSync(new URL(path,import.meta.url),"utf8");
  const js=ts.transpile(source,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
  const exports={};
  compileFunction(js,["exports","require"])(exports,(name)=>{
    if (Object.hasOwn(imports,name)) return imports[name];
    if (name === "@/lib/mercado-pago/storefront") return storefront;
    if (name.startsWith("@/lib/mercado-pago/routes/")) return load("../src/" + name.slice(2) + ".ts",imports);
    return require(name);
  });
  return exports;
}
const storefront=load("../src/lib/mercado-pago/storefront.ts");
const validation=load("../src/lib/mercado-pago/checkout-validation.ts",{"./storefront":storefront});
const checkout=load("../src/lib/mercado-pago/checkout.ts",{
  "./checkout-validation":validation,"./storefront":storefront,"@/lib/supabase/server":{},
  "./sandbox-crypto":load("../src/lib/mercado-pago/sandbox-crypto.ts"),
});
const tenantId=storefront.TEST_TENANT_ID;
const testCheckoutConfig={mode:"test",tenantId,slug:storefront.TEST_SLUG,origin:"https://betel.example.com"};
const order={
  id:randomUUID(),tenant_id:tenantId,items:[{variantId:randomUUID(),title:"Guayabera ficticia",unitCents:10000,quantity:1}],
  subtotal_cents:10000,shipping_cents:15000,total_cents:25000,
  buyer:{name:"Comprador Ficticio",email:"comprador@example.com",phone:"9991234567",postalCode:"97000",
    state:"Yucatan",city:"Merida",neighborhood:"Centro",street:"Calle 60",exterior:"100",interior:"",references:""},
  provider_id:null,checkout_url:null,
};
const providerOrder={
  id:"ORDTST12345LOCAL",external_reference:order.id,user_id:"100",currency:"MXN",country_code:"MEX",
  total_amount:"250.00",status:"created",status_detail:"created",total_paid_amount:"0.00",
  checkout_url:"https://www.mercadopago.com.mx/checkout/v1/redirect?order_id=ORDTST12345LOCAL",
};

test("the official store uses a different payment environment and identifies its own seller", () => {
  const liveId = "ORD01LIVEFIXTURE";
  const liveOrder = { ...order, tenant_id: storefront.LIVE_TENANT_ID };
  const payment = { ...providerOrder, id: liveId };
  assert.equal(validation.validateProviderOrder(payment, liveOrder, "100", true).id, liveId);
  assert.throws(() => validation.validateProviderOrder(providerOrder, liveOrder, "100", true));
  assert.throws(() => validation.validateProviderOrder(payment, liveOrder, "200", true));
  assert.throws(() => validation.validateProviderOrder(payment, order, "100"));
  const input = { id: order.id, expectedTotalCents: 25000, buyer: order.buyer,
    items: [{ variantId: order.items[0].variantId, quantity: 1 }] };
  assert.equal(validation.livePurchaseSchema.safeParse({ ...input, tenantId }).success, false);
  assert.equal(validation.livePurchaseSchema.safeParse({ ...input, tenantId: storefront.LIVE_TENANT_ID }).success, true);
});

test("a production order cannot use test credentials or a different tenant", async (t) => {
  const config = { ...testCheckoutConfig, mode: "live", tenantId: storefront.LIVE_TENANT_ID,
    slug: storefront.LIVE_SLUG, accessToken: "local-live-fixture", sellerId: "100", webhookSecret: "local-secret" };
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    assert.ok(url.endsWith("/users/me"));
    return Response.json({ id: 100, site_id: "MLM", tags: ["test_user"] });
  });
  await assert.rejects(checkout.createProviderOrder(config, order), /otra tienda/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(checkout.createProviderOrder(config, { ...order, tenant_id: config.tenantId }), /otro entorno/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("the official checkout rejects the pilot and reserves stock through the official endpoint", async () => {
  const liveOrder = { ...order, tenant_id: storefront.LIVE_TENANT_ID, status: "pending", checkout_url: "https://example.test" };
  let reservations = 0;
  const config = { ...testCheckoutConfig, mode: "live", tenantId: liveOrder.tenant_id,
    secret: "l".repeat(43), pilotKey: "p".repeat(43), db: {
    rpc(name, args) {
      assert.equal(name, "checkout_reserve_live");
      assert.equal(args.p_id, liveOrder.id);
      reservations++;
      return { single: async () => ({ data: liveOrder, error: null }) };
    },
  } };
  const route = load("../src/app/api/checkout/route.ts",{
    "@/lib/mercado-pago/checkout-validation": validation,
    "@/lib/mercado-pago/checkout": {
      ...checkout,
      checkoutConfig: (mode) => { assert.equal(mode,"live"); return config; },
      checkoutInstallation: async () => ({}), limit: async () => {},
      assertSeller: async () => "100",
      createProviderOrder: async (_config, reserved) => reserved,
    },
  });
  const purchase = (tenant, key) => route.POST(new NextRequest(config.origin + "/api/checkout", {
    method: "POST", headers: { origin: config.origin, "Content-Type": "application/json", "X-Betel-Pilot-Key": key },
    body: JSON.stringify({ id: liveOrder.id, tenantId: tenant, expectedTotalCents: 25000, buyer: order.buyer,
      items: [{ variantId: order.items[0].variantId, quantity: 1 }] }),
  }));
  const responseWithoutKey = await route.GET(new NextRequest(config.origin + "/api/checkout?tenantId=" + config.tenantId));
  assert.deepEqual(await responseWithoutKey.json(), { enabled: false });
  assert.equal((await purchase(config.tenantId, "")).status, 404);
  assert.equal((await purchase(config.tenantId, "x".repeat(43))).status, 404);
  assert.equal((await purchase(tenantId, config.pilotKey)).status, 400);
  assert.equal(reservations, 0);
  const response = await purchase(config.tenantId, config.pilotKey);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).token, validation.privateToken(order.id, config.secret));
  assert.equal(reservations, 1);
});

test("Avaris rejects a Betel cart and uses its own reservation and receipt", async () => {
  const avaris = storefront.checkoutStores.avaris;
  const config = { ...testCheckoutConfig, mode: "live", tenantId: avaris.tenantId,
    slug: avaris.slug, secret: "a".repeat(43), pilotKey: "p".repeat(43) };
  let reservations = 0;
  config.db = {
    rpc(name, { p_id }) {
      assert.equal(name, "checkout_reserve_avaris");
      reservations++;
      return { single: async () => ({
        data: { ...order, id: p_id, tenant_id: config.tenantId, status: "pending", checkout_url: "https://example.test" },
        error: null,
      }) };
    },
  };
  const route = load("../src/app/api/checkout-avaris/route.ts", {
    "@/lib/mercado-pago/checkout-validation": validation,
    "@/lib/mercado-pago/checkout": {
      ...checkout,
      checkoutConfig: (target) => { assert.equal(target, "avaris"); return config; },
      checkoutInstallation: async () => ({}), limit: async () => {}, assertSeller: async () => "100",
      createProviderOrder: async (_config, reserved) => reserved,
    },
  });
  const purchase = (tenant) => route.POST(new NextRequest(config.origin + avaris.api, {
    method: "POST", headers: { origin: config.origin, "X-Betel-Pilot-Key": config.pilotKey },
    body: JSON.stringify({ id: order.id, tenantId: tenant, expectedTotalCents: 25000, buyer: order.buyer,
      items: [{ variantId: order.items[0].variantId, quantity: 1 }] }),
  }));
  assert.equal((await purchase(storefront.LIVE_TENANT_ID)).status, 400);
  assert.equal(reservations, 0);
  const response = await purchase(avaris.tenantId);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.token, validation.privateToken(order.id, config.secret));
  assert.equal(reservations, 1);
});

test("checkout only accepts the fictional tenant and supported quantities",()=>{
  const input={id:order.id,tenantId,expectedTotalCents:25000,buyer:order.buyer,items:[{variantId:order.items[0].variantId,quantity:1}]};
  assert.equal(validation.purchaseSchema.safeParse(input).success,true);
  assert.equal(validation.purchaseSchema.safeParse({...input,tenantId:randomUUID()}).success,false);
  assert.equal(validation.purchaseSchema.safeParse({...input,price:1}).success,false);
  assert.equal(validation.purchaseSchema.safeParse({...input,items:[{...input.items[0],quantity:-1}]}).success,false);
  assert.equal(validation.purchaseSchema.safeParse({...input,buyer:{...order.buyer,email:"invalid"}}).success,false);
});

test("private order access is bound to a random order ID and server secret",()=>{
  const secret="x".repeat(43);
  const token=validation.privateToken(order.id,secret);
  assert.equal(validation.validToken(order.id,token,secret),true);
  assert.equal(validation.validToken(randomUUID(),token,secret),false);
  assert.equal(validation.validToken(order.id,token,"z".repeat(43)),false);
  assert.equal(validation.validToken(order.id,"é".repeat(43),secret),false);
});

test("provider response must match test mode, seller, order, currency and amount",()=>{
  assert.equal(validation.validateProviderOrder(providerOrder,order,"100").id,providerOrder.id);
  for(const mutation of [
    {id:"ORDREAL12345"},{user_id:"200"},{external_reference:randomUUID()},
    {currency:"USD"},{country_code:"ARG"},{total_amount:"0.01"},
    {status:"processed",status_detail:"accredited",total_paid_amount:"1.00"},
  ])assert.throws(()=>validation.validateProviderOrder({...providerOrder,...mutation},order,"100"));
  assert.throws(()=>validation.validateCheckoutUrl("https://attacker.example/checkout/v1/redirect?order_id="+providerOrder.id,providerOrder.id));
  assert.equal(validation.validateCheckoutUrl(providerOrder.checkout_url,providerOrder.id),providerOrder.checkout_url);
});

test("webhook signatures are verified, and replay cannot forge a different resource",()=>{
  const secret="webhook-test-secret";
  const id=providerOrder.id;const requestId=randomUUID();const ts="1795276800";
  const hash=createHmac("sha256",secret).update(`id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`).digest("hex");
  const signature=`ts=${ts},v1=${hash}`;
  assert.equal(validation.verifyWebhook(signature,requestId,id,secret),true);
  assert.equal(validation.verifyWebhook(signature,requestId,id+"OTHER",secret),false);
  assert.equal(validation.verifyWebhook(signature,requestId,id,"different-secret"),false);
  assert.equal(validation.verifyWebhook("ts=1,v1=bad",requestId,id,secret),false);
});

test("direct integration accepts APP_USR sandbox credentials only when the seller is a test user",async(t)=>{
  const config={...testCheckoutConfig,secret:"a".repeat(43),
    accessToken:"APP_USR-fake-test-token",sellerId:"100",
    webhookSecret:"fake-test-webhook-secret"};
  const calls=[];
  let testSeller=true;
  let saved={...order};
  config.db={from(){return{
    update(values){return{eq(){return this;},is(){saved={...saved,...values};return {error:null};}}},
    select(){return{eq(){return this;},maybeSingle(){return {data:saved,error:null};}}},
  };}};
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    calls.push({url,options});
    assert.equal(options.headers.Authorization,"Bearer APP_USR-fake-test-token");
    if(url.endsWith("/users/me"))return Response.json({id:100,site_id:"MLM",tags:testSeller?["test_user"]:[]});
    if(url.endsWith("/v1/payment_methods"))return Response.json([
      {id:"visa",payment_type_id:"credit_card"},{id:"oxxo",payment_type_id:"ticket"},
      {id:"mp",payment_type_id:"digital_wallet"},
    ]);
    assert.equal(url,"https://api.mercadopago.com/v1/orders");
    const body=JSON.parse(options.body);
    assert.equal(options.headers["X-Idempotency-Key"],order.id);
    assert.equal(body.total_amount,"250.00");
    assert.deepEqual(body.config.payment_method.not_allowed_types,["ticket","wallet"]);
    assert.equal(body.items.reduce((sum,item)=>sum+Number(item.unit_price)*item.quantity,0),250);
    assert.ok(body.config.online.success_url.includes("#"));
    return Response.json(providerOrder);
  });
  assert.equal((await checkout.createProviderOrder(config,order)).provider_id,providerOrder.id);
  testSeller=false;
  await assert.rejects(checkout.createProviderOrder(config,{...order,id:randomUUID()}));
  assert.equal(calls.filter((call)=>call.url.endsWith("/v1/orders")).length,1);
});

test("public checkout rejects another origin before reaching any database",async()=>{
  let touched=false;
  const route=load("../src/app/api/test-checkout/route.ts",{
    "@/lib/mercado-pago/checkout-validation":validation,
    "@/lib/mercado-pago/checkout":{
      ...checkout,checkoutConfig:()=>({origin:"https://betel.example.com"}),
      checkoutInstallation:()=>{touched=true;throw new Error("Should not be called");},
    },
  });
  const response=await route.POST(new NextRequest("https://betel.example.com/api/test-checkout",{
    method:"POST",headers:{origin:"https://attacker.example"},
  }));
  assert.equal(response.status,404);assert.equal(touched,false);
});

test("a forged webhook cannot reach the database",async()=>{
  let touched=false;
  const route=load("../src/app/api/test-checkout/webhook/route.ts",{
    "@/lib/mercado-pago/checkout-validation":validation,
    "@/lib/mercado-pago/checkout":{
      ...checkout,checkoutConfig:()=>({webhookSecret:"fake-secret"}),
      checkoutInstallation:()=>{touched=true;},
    },
  });
  const response=await route.POST(new NextRequest("https://betel.example.com/api/test-checkout/webhook?data.id="+providerOrder.id,{method:"POST"}));
  assert.equal(response.status,401);assert.equal(touched,false);
});

test("checkout receives a single reserved row through the real Supabase RPC client",async()=>{
  const {createClient}=require("@supabase/supabase-js");
  let reserveRequests=0;
  const db=createClient("https://database.example.test","fake-service-key",{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:async(url,options)=>{
      assert.equal(new URL(url).pathname,"/rest/v1/rpc/checkout_reserve");
      const headers=new Headers(options.headers);
      assert.equal(headers.get("accept"),"application/vnd.pgrst.object+json");
      const body=JSON.parse(options.body);
      assert.equal(body.p_expected_total_cents,25000);
      reserveRequests++;
      return Response.json(order);
    }},
  });
  const config={...testCheckoutConfig,secret:"s".repeat(43),db};
  const route=load("../src/app/api/test-checkout/route.ts",{
    "@/lib/mercado-pago/checkout-validation":validation,
    "@/lib/mercado-pago/checkout":{
      ...checkout,checkoutConfig:()=>config,checkoutInstallation:async()=>({}),limit:async()=>{},
      assertSeller:async()=>"100",
      createProviderOrder:async(_config,reserved)=>{
        assert.equal(reserved.id,order.id);
        return {...reserved,checkout_url:providerOrder.checkout_url};
      },
    },
  });
  const response=await route.POST(new NextRequest(config.origin+"/api/test-checkout",{
    method:"POST",headers:{origin:config.origin,"Content-Type":"application/json"},
    body:JSON.stringify({id:order.id,tenantId,expectedTotalCents:25000,buyer:order.buyer,
      items:[{variantId:order.items[0].variantId,quantity:1}]}),
  }));
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.id,order.id);
  assert.equal(result.token,validation.privateToken(order.id,config.secret));
  assert.equal(reserveRequests,1);
});

test("internal product access verifies the authenticated tenant and rejects buyers",async()=>{
  let role="seller";let userTenant=tenantId;
  const access=load("../src/lib/supabase/verify-tenant.ts",{
    "./server":{createClient:async()=>({
      auth:{getUser:async()=>({data:{user:{id:randomUUID()}},error:null})},
      from:()=>({select:()=>({eq(){return this;},maybeSingle:async()=>({
        data:{tenant_id:userTenant,role,is_active:true},
      })})}),
    })},
  });
  assert.equal(await access.canReadInternalTenant(tenantId),true);
  userTenant=randomUUID();assert.equal(await access.canReadInternalTenant(tenantId),false);
  userTenant=tenantId;role="buyer";assert.equal(await access.canReadInternalTenant(tenantId),false);
});

test("a signed order notice reconciles against Mercado Pago and registers the provider result", async (t) => {
  const saved = { ...order, provider_id: providerOrder.id, status: "pending" };
  const secret = "local-test-webhook-secret";
  const requestId = "webhook-fixture";
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", secret)
    .update("id:" + providerOrder.id.toLowerCase() + ";request-id:" + requestId + ";ts:" + timestamp + ";")
    .digest("hex");
  const providerDate = "2026-11-28T17:51:17Z";
  let applied;
  const config = {
    ...testCheckoutConfig, accessToken: "token-fixture", sellerId: "100", webhookSecret: secret,
    db: {
      from(table) { return {
        select() { return this; }, eq() { return this; },
        single() { assert.equal(table, "checkout_test_installation"); return { data: { mp_connection_disabled: false } }; },
        maybeSingle() { return { data: saved }; },
      }; },
      async rpc(name, params) {
        assert.equal(name, "checkout_apply_payment");
        applied = params;
        return { error: null };
      },
    },
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/users/me")) return Response.json({ id: 100, site_id: "MLM", tags: ["test_user"] });
    assert.equal(url, "https://api.mercadopago.com/v1/orders/" + providerOrder.id);
    return Response.json({ ...providerOrder, status: "processed", status_detail: "accredited", total_paid_amount: "250.00", last_updated_date: providerDate });
  });
  const route = load("../src/app/api/test-checkout/webhook/route.ts", {
    "@/lib/mercado-pago/checkout-validation": validation,
    "@/lib/mercado-pago/checkout": { ...checkout, checkoutConfig: () => config, checkoutInstallation: async () => {}, limit: async () => {} },
  });
  const result = await route.POST(new NextRequest("https://betel.example.com/api/test-checkout/webhook?type=order&data.id=" + providerOrder.id, {
    method: "POST", headers: { "x-request-id": requestId, "x-signature": "ts=" + timestamp + ",v1=" + signature },
  }));
  assert.equal(result.status, 200);
  assert.deepEqual(applied, { p_id: order.id, p_provider_id: providerOrder.id, p_status: "paid", p_updated_at: providerDate, p_webhook: true });
});

test("shipping requires a recorded sale and a fresh approved result without relying on webhook arrival", async () => {
  const paid = { ...order, provider_id: providerOrder.id, sale_id: randomUUID(), status: "paid", fulfillment: "preparing", webhook_verified: false };
  let current = paid;
  let lastUpdate;
  let checked = false;
  const config = { ...testCheckoutConfig, db: { from() {
    return { update(values) { lastUpdate = values; return this; }, eq() { return this; }, select() { return this; }, maybeSingle() { return { data: { id: order.id } }; } };
  } } };
  const routeImports = {
    "@/lib/mercado-pago/checkout-validation": validation,
    "@/lib/mercado-pago/checkout": {
      ...checkout, checkoutConfig: () => config, checkoutAdmin: async () => {}, checkoutInstallation: async () => {},
      getOrder: async () => current,
      reconcile: async (_config, stored, webhook, requirePaid) => {
        assert.equal(webhook, false);
        assert.equal(requirePaid, true);
        checked = true;
        return stored;
      },
    },
  };
  const route = load("../src/app/api/admin/test-checkout/route.ts", routeImports);
  const ship = () => route.POST(new NextRequest(config.origin + "/api/admin/test-checkout", {
    method: "POST", headers: { origin: config.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "fulfillment", id: order.id, fulfillment: "shipped", tracking: "LOCAL-GUIDE" }),
  }));
  current = { ...paid, status: "pending" };
  assert.equal((await ship()).status, 409);
  assert.equal(checked, false);
  assert.equal(lastUpdate, undefined);
  current = paid;
  assert.equal((await ship()).status, 200);
  assert.equal(checked, true);
  assert.deepEqual(lastUpdate, { fulfillment: "shipped", tracking: "LOCAL-GUIDE" });

  const api = load("../src/app/api/admin/checkout-avaris/route.ts", routeImports);
  const changeAvarisShipment = (fields) => api.POST(new NextRequest(config.origin + "/api/admin/checkout-avaris", {
    method: "POST", headers: { origin: config.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "fulfillment", id: order.id, fulfillment: "shipped", tracking: "LOCAL-GUIDE", ...fields }),
  }));
  checked = false;
  assert.equal((await changeAvarisShipment({})).status, 400);
  assert.equal(checked, false);
  assert.equal((await changeAvarisShipment({ carrier: "Estafeta" })).status, 200);
  assert.deepEqual(lastUpdate, { fulfillment: "shipped", tracking: "LOCAL-GUIDE", carrier: "Estafeta" });
  current = { ...paid, carrier: "Estafeta", tracking: "LOCAL-GUIDE", fulfillment: "shipped" };
  assert.equal((await changeAvarisShipment({ fulfillment: "delivered", tracking: "DIFFERENT" })).status, 200);
  assert.deepEqual(lastUpdate, { fulfillment: "delivered", tracking: "LOCAL-GUIDE" });
});

test("administrator connection stores encrypted test credentials and keeps the enrolled seller", async (t) => {
  const candidate = { accessToken: "APP_USR-fictitious-test-credential", webhookSecret: "a".repeat(64) };
  let envelope = null;
  let disabled = false;
  let sellerId = 100;
  let sellerTags = ["test_user"];
  const config = {
    ...testCheckoutConfig, credentialKey: Buffer.alloc(32, 8).toString("base64"),
    sellerId: "100",
    accessToken: "legacy-test-token",
    db: { from(table) {
      assert.equal(table, "checkout_test_installation");
      return {
        eq() { return this; },
        select() { return this; },
        is() { return this; },
        single() { return { data: { mp_test_credentials: envelope, mp_connection_disabled: disabled } }; },
        update(values) { this.pending = values.mp_test_credentials; return this; },
        maybeSingle() { envelope = this.pending; return { data: { tenant_id: tenantId } }; },
      };
    } },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.mercadopago.com/users/me");
    assert.equal(options.headers.Authorization, "Bearer " + candidate.accessToken);
    return Response.json({ id: sellerId, site_id: "MLM", tags: sellerTags });
  });

  assert.equal((await checkout.checkoutWithConnection(config)).accessToken, "legacy-test-token");
  sellerTags = [];
  await assert.rejects(checkout.saveConnection(config, candidate), { status: 400 });
  assert.equal(envelope, null);
  sellerTags = ["test_user"];
  sellerId = 200;
  await assert.rejects(checkout.saveConnection(config, candidate), { status: 409 });
  assert.equal(envelope, null);
  sellerId = 100;
  assert.equal(await checkout.saveConnection(config, candidate), "100");
  assert.ok(envelope && !envelope.includes(candidate.accessToken) && !envelope.includes(candidate.webhookSecret));
  const connection = await checkout.checkoutWithConnection(config);
  assert.equal(connection.accessToken, candidate.accessToken);
  assert.equal(connection.webhookSecret, candidate.webhookSecret);
  await assert.rejects(checkout.checkoutWithConnection({ ...config, credentialKey: Buffer.alloc(32, 9).toString("base64") }));
  disabled = true;
  assert.equal((await checkout.checkoutWithConnection(config)).accessToken, undefined);
});

test("Avaris emails reuse a frozen payload on retry and send the shipping guide only to the buyer", async (t) => {
  const shipping = load("../src/lib/mercado-pago/shipping.ts");
  const template = load("../src/lib/mercado-pago/order-email-template.ts", { "./shipping": shipping });
  const avaris = storefront.checkoutStores.avaris;
  const config = { ...avaris, origin: "https://avaris.example.com", secret: "a".repeat(43) };
  const buyer = { ...order.buyer, name: "Mariana <Torres>", email: "mariana@example.com", city: "Mérida", state: "Yucatán" };
  const actualOrder = { ...order, buyer, status: "paid", sale_id: randomUUID(), carrier: "Estafeta", tracking: "0000000012345678901234" };
  let variantSize = "M";
  const job = {
    id: randomUUID(), order_id: actualOrder.id, event: "purchase_confirmed", occurred_at: "2026-12-04T12:10:00Z",
    lease_token: randomUUID(), attempts: 1, payload: null,
  };
  let statusCode = 503;
  const requests = [];
  let gmailSender = null;
  let smtpError = null;
  const smtpMessages = [];
  config.db = {
    rpc(name) {
      assert.equal(name, "claim_avaris_checkout_emails");
      return { data: [job], error: null };
    },
    from(table) {
      assert.equal(table, "checkout_email_jobs");
      return {
        update(patch) { this.patch = patch; return this; },
        eq(column, value) { assert.equal(value, column === "state" ? "pending" : job[column]); return this; },
        select() { return this; },
        maybeSingle() { Object.assign(job, this.patch); return { data: { id: job.id } }; },
      };
    },
  };
  const worker = load("../src/lib/mercado-pago/order-emails.ts", {
    "./checkout": {
      privateOrderUrl: checkout.privateOrderUrl,
      getOrder: async () => actualOrder,
      publicOrder: async () => ({
        id: actualOrder.id, buyer, items: actualOrder.items.map((item) => ({
          ...item, title: "Guayabera <edición>", color: "Blanco", size: variantSize,
          imageUrl: config.origin + "/products/avaris.jpg",
        })), subtotalCents: 10000, shippingCents: 15000, totalCents: 25000,
      }),
    },
    "./order-email-template": template,
    "./storefront": storefront,
    "./gmail": {
      readGmailSender: async () => gmailSender,
      gmailTransport: () => ({ async sendMail(message) {
        smtpMessages.push(message);
        if (smtpError) throw smtpError;
      } }),
    },
  });
  const env = {
    AVARIS_EMAIL_API_KEY: "synthetic-key", AVARIS_EMAIL_FROM: "pedidos@example.com", AVARIS_EMAIL_REPLY_TO: "ayuda@example.com",
  };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, env);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    requests.push({ key: options.headers["Idempotency-Key"], body: options.body });
    return Response.json({ id: "mock-resend-id" }, { status: statusCode });
  });

  assert.equal(await worker.processAvarisEmails(testCheckoutConfig), null);
  delete process.env.AVARIS_EMAIL_FROM;
  assert.equal(await worker.processAvarisEmails(config), null);
  process.env.AVARIS_EMAIL_FROM = env.AVARIS_EMAIL_FROM;
  assert.deepEqual(await worker.processAvarisEmails(config), { sent: 0, retry: 1, failed: 0 });
  const first = JSON.parse(requests[0].body);
  assert.deepEqual(first.to, [buyer.email]);
  assert.equal(first.reply_to, env.AVARIS_EMAIL_REPLY_TO);
  assert.match(first.html, /Guayabera &lt;edición&gt;/);
  assert.match(first.html, /Talla M/);
  assert.match(first.html, /Mérida.*Yucatán/);
  assert.match(first.html, /\/products\/avaris.jpg/);
  assert.ok(first.html.includes(checkout.privateOrderUrl(config, actualOrder.id)));
  assert.ok(!first.html.includes(buyer.phone));

  variantSize = "XL";
  Object.assign(job, { lease_token: randomUUID(), attempts: 2 });
  statusCode = 200;
  assert.deepEqual(await worker.processAvarisEmails(config), { sent: 1, retry: 0, failed: 0 });
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(job.payload, null);
  assert.equal(job.state, "sent");

  Object.assign(job, { id: randomUUID(), event: "order_shipped", attempts: 1, lease_token: randomUUID() });
  assert.deepEqual(await worker.processAvarisEmails(config), { sent: 1, retry: 0, failed: 0 });
  const shipped = JSON.parse(requests[2].body);
  assert.notEqual(requests[2].key, requests[0].key);
  assert.match(shipped.subject, /ya fue enviado/);
  assert.match(shipped.html, /https:\/\/www\.estafeta\.com\/rastrear-envio/);
  assert.match(shipped.text, /0000000012345678901234/);

  config.credentialKey = "synthetic";
  gmailSender = { email: "avaris-fixture@gmail.com", appPassword: "a".repeat(16) };
  Object.assign(job, { id: randomUUID(), event: "purchase_confirmed", attempts: 1, lease_token: randomUUID() });
  smtpError = Object.assign(new Error("fictitious transient rejection"), { responseCode: 421 });
  assert.deepEqual(await worker.processAvarisEmails(config), { sent: 0, retry: 1, failed: 0 });
  assert.equal(job.smtp_started, false);
  smtpError = null;
  Object.assign(job, { attempts: 2, lease_token: randomUUID() });
  assert.deepEqual(await worker.processAvarisEmails(config), { sent: 1, retry: 0, failed: 0 });
  assert.equal(smtpMessages[0].messageId, smtpMessages[1].messageId);
  assert.equal(smtpMessages[1].from, "Avaris Moda Atemporal <avaris-fixture@gmail.com>");
  assert.deepEqual(smtpMessages[1].to, [buyer.email]);
  Object.assign(job, { lease_token: randomUUID(), smtp_started: true });
  assert.deepEqual(await worker.processAvarisEmails(config), { sent: 0, retry: 0, failed: 1 });
  assert.equal(smtpMessages.length, 2);
});
