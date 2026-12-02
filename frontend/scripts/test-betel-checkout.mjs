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
  compileFunction(js,["exports","require"])(exports,(name)=>Object.hasOwn(imports,name)?imports[name]:require(name));
  return exports;
}
const validation=load("../src/lib/mercado-pago/checkout-validation.ts");
const checkout=load("../src/lib/mercado-pago/checkout.ts",{
  "./checkout-validation":validation,"@/lib/supabase/server":{},
  "./sandbox-crypto":load("../src/lib/mercado-pago/sandbox-crypto.ts"),
});
const tenantId=validation.TEST_TENANT_ID;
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
  const config={origin:"https://betel.example.com",BETEL_TEST_SECRET:"a".repeat(43),
    BETEL_MP_TEST_ACCESS_TOKEN:"APP_USR-fake-test-token",BETEL_MP_TEST_SELLER_ID:"100",
    BETEL_MP_TEST_WEBHOOK_SECRET:"fake-test-webhook-secret"};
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
      testInstallation:()=>{touched=true;throw new Error("Should not be called");},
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
      ...checkout,checkoutConfig:()=>({BETEL_MP_TEST_WEBHOOK_SECRET:"fake-secret"}),
      testInstallation:()=>{touched=true;},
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
  const config={origin:"https://betel.example.com",BETEL_TEST_SECRET:"s".repeat(43),db};
  const route=load("../src/app/api/test-checkout/route.ts",{
    "@/lib/mercado-pago/checkout-validation":validation,
    "@/lib/mercado-pago/checkout":{
      ...checkout,checkoutConfig:()=>config,testInstallation:async()=>({}),limit:async()=>{},
      assertTestSeller:async()=>"100",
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
  assert.equal(result.token,validation.privateToken(order.id,config.BETEL_TEST_SECRET));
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
    BETEL_MP_TEST_ACCESS_TOKEN: "token-fixture", BETEL_MP_TEST_SELLER_ID: "100", BETEL_MP_TEST_WEBHOOK_SECRET: secret,
    db: {
      from() { return { select() { return this; }, eq() { return this; }, maybeSingle() { return { data: saved }; } }; },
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
    "@/lib/mercado-pago/checkout": { ...checkout, checkoutConfig: () => config, testInstallation: async () => {}, limit: async () => {} },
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
  const config = { origin: "https://betel.example.com", db: { from() {
    return { update(values) { lastUpdate = values; return this; }, eq() { return this; }, select() { return this; }, maybeSingle() { return { data: { id: order.id } }; } };
  } } };
  const route = load("../src/app/api/admin/test-checkout/route.ts", {
    "@/lib/mercado-pago/checkout-validation": validation,
    "@/lib/mercado-pago/checkout": {
      ...checkout, checkoutConfig: () => config, testAdmin: async () => {}, testInstallation: async () => {},
      getOrder: async () => current,
      reconcile: async (_config, stored, webhook, requirePaid) => {
        assert.equal(webhook, false);
        assert.equal(requirePaid, true);
        checked = true;
        return stored;
      },
    },
  });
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
});

test("administrator connection stores encrypted test credentials and keeps the enrolled seller", async (t) => {
  const candidate = { accessToken: "APP_USR-fictitious-test-credential", webhookSecret: "a".repeat(64) };
  let envelope = null;
  let sellerId = 100;
  let sellerTags = ["test_user"];
  const config = {
    BETEL_TEST_CREDENTIAL_KEY: Buffer.alloc(32, 8).toString("base64"),
    BETEL_MP_TEST_SELLER_ID: "100",
    BETEL_MP_TEST_ACCESS_TOKEN: "legacy-test-token",
    db: { from(table) {
      assert.equal(table, "checkout_test_installation");
      return {
        eq() { return this; },
        select() { return this; },
        is() { return this; },
        single() { return { data: { mp_test_credentials: envelope } }; },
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

  assert.equal((await checkout.checkoutWithTestConnection(config)).BETEL_MP_TEST_ACCESS_TOKEN, "legacy-test-token");
  sellerTags = [];
  await assert.rejects(checkout.saveTestConnection(config, candidate), { status: 400 });
  assert.equal(envelope, null);
  sellerTags = ["test_user"];
  sellerId = 200;
  await assert.rejects(checkout.saveTestConnection(config, candidate), { status: 409 });
  assert.equal(envelope, null);
  sellerId = 100;
  assert.equal(await checkout.saveTestConnection(config, candidate), "100");
  assert.ok(envelope && !envelope.includes(candidate.accessToken) && !envelope.includes(candidate.webhookSecret));
  const connection = await checkout.checkoutWithTestConnection(config);
  assert.equal(connection.BETEL_MP_TEST_ACCESS_TOKEN, candidate.accessToken);
  assert.equal(connection.BETEL_MP_TEST_WEBHOOK_SECRET, candidate.webhookSecret);
  await assert.rejects(checkout.checkoutWithTestConnection({ ...config, BETEL_TEST_CREDENTIAL_KEY: Buffer.alloc(32, 9).toString("base64") }));
});
