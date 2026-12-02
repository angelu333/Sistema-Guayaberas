import { createHash, randomUUID } from "node:crypto";
import { createClient as createDatabase } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { encryptSandboxCredentials, decryptSandboxCredentials } from "./sandbox-crypto";
import {
  TEST_TENANT_ID, TEST_SLUG, privateToken, validateProviderOrder, validateCheckoutUrl,
  type CheckoutOrder,
} from "./checkout-validation";

export const checkoutHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

export class CheckoutError extends Error {
  constructor(message: string, public status = 503) { super(message); }
}

export function checkoutConfig() {
  const parsed = z.object({
    BETEL_TEST_CHECKOUT: z.literal("enabled"),
    BETEL_TEST_ORIGIN: z.url(),
    BETEL_TEST_ADMIN_IDS: z.string().transform((value) => value.split(",").map((id) => id.trim()))
      .pipe(z.array(z.uuid()).min(1)),
    BETEL_TEST_SECRET: z.string().min(43),
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
    BETEL_MP_TEST_ACCESS_TOKEN: z.string().min(1).optional(),
    BETEL_MP_TEST_SELLER_ID: z.string().regex(/^[1-9]\d*$/).optional(),
    BETEL_MP_TEST_WEBHOOK_SECRET: z.string().min(16).optional(),
    BETEL_TEST_CRON_SECRET: z.string().min(32).optional(),
    BETEL_TEST_CREDENTIAL_KEY: z.string().regex(/^[A-Za-z0-9+/]{43}=$/).optional(),
  }).safeParse(process.env);
  if (!parsed.success) return null;
  const env = parsed.data;
  const origin = new URL(env.BETEL_TEST_ORIGIN);
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/") return null;
  return {
    ...env, origin: origin.origin,
    db: createDatabase(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }),
  };
}
export type TestConfig = NonNullable<ReturnType<typeof checkoutConfig>>;

export const testCredentialsSchema = z.object({
  accessToken: z.string().trim().regex(/^[A-Za-z0-9_-]{24,512}$/),
  webhookSecret: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
}).strict();

const storedTestCredentials = testCredentialsSchema.extend({ sellerId: z.string().regex(/^[1-9]\d*$/) });
const credentialsContext = "betel:checkout:test:" + TEST_TENANT_ID;

async function testCredentialEnvelope(config: TestConfig) {
  if (!config.BETEL_TEST_CREDENTIAL_KEY) return null;
  const { data, error } = await config.db.from("checkout_test_installation")
    .select("mp_test_credentials").eq("tenant_id", TEST_TENANT_ID).single();
  if (error || !data) throw new CheckoutError("No se pudo cargar la conexión de prueba.");
  return data.mp_test_credentials as string | null;
}

export async function checkoutWithTestConnection(config: TestConfig): Promise<TestConfig> {
  const envelope = await testCredentialEnvelope(config);
  if (!envelope || !config.BETEL_TEST_CREDENTIAL_KEY) return config;
  const credentials = storedTestCredentials.parse(decryptSandboxCredentials(
    Buffer.from(config.BETEL_TEST_CREDENTIAL_KEY, "base64"), credentialsContext, envelope,
  ));
  if (config.BETEL_MP_TEST_SELLER_ID && credentials.sellerId !== config.BETEL_MP_TEST_SELLER_ID) {
    throw new CheckoutError("La cuenta de prueba no coincide con la autorizada.");
  }
  return { ...config, BETEL_MP_TEST_ACCESS_TOKEN: credentials.accessToken,
    BETEL_MP_TEST_SELLER_ID: credentials.sellerId, BETEL_MP_TEST_WEBHOOK_SECRET: credentials.webhookSecret };
}

export async function saveTestConnection(config: TestConfig, credentials: z.infer<typeof testCredentialsSchema>) {
  if (!config.BETEL_TEST_CREDENTIAL_KEY) throw new CheckoutError("La captura de credenciales aún no está habilitada.", 409);
  const key = Buffer.from(config.BETEL_TEST_CREDENTIAL_KEY, "base64");
  const previous = await testCredentialEnvelope(config);
  const stored = previous ? storedTestCredentials.parse(decryptSandboxCredentials(key, credentialsContext, previous)) : null;
  const expected = config.BETEL_MP_TEST_SELLER_ID || stored?.sellerId;
  let sellerId: string;
  try { sellerId = await lookupTestSeller(credentials.accessToken); }
  catch { throw new CheckoutError("Mercado Pago no verificó una cuenta de vendedor de prueba de México. Revisa el Access Token.", 400); }
  if (expected && sellerId !== expected) throw new CheckoutError("Usa la cuenta de prueba que ya estaba vinculada a Betel.", 409);
  const encrypted = encryptSandboxCredentials(key, credentialsContext, { ...credentials, sellerId });
  const update = config.db.from("checkout_test_installation").update({ mp_test_credentials: encrypted }).eq("tenant_id", TEST_TENANT_ID);
  const { data, error } = await (previous ? update.eq("mp_test_credentials", previous) : update.is("mp_test_credentials", null)).select("tenant_id").maybeSingle();
  if (error || !data) throw new CheckoutError("No se pudo guardar la conexión. Vuelve a intentarlo.", 409);
  return sellerId;
}

export async function testInstallation(config: TestConfig) {
  const { data, error } = await config.db.from("checkout_test_installation")
    .select("tenant_id,location_id,shipping_cents,postal_codes,accepting_orders,pos_atomic_ready").eq("id", true).single();
  if (error || data?.tenant_id !== TEST_TENANT_ID) throw new CheckoutError("La tienda de prueba esta pendiente de instalar.");
  if (!data.pos_atomic_ready) throw new CheckoutError("Falta completar la proteccion del POS de prueba.");
  const { data: tenant } = await config.db.from("tenants")
    .select("id").eq("id", TEST_TENANT_ID).eq("slug", TEST_SLUG).eq("is_active", true).maybeSingle();
  if (!tenant) throw new CheckoutError("La tienda de prueba no esta disponible.");
  return data as {
    tenant_id: string; location_id: string; shipping_cents: number;
    postal_codes: string[]; accepting_orders: boolean;
  };
}

export async function testAdmin(config: TestConfig) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user || !config.BETEL_TEST_ADMIN_IDS.includes(user.id)) {
    throw new CheckoutError("Acceso no autorizado.", 403);
  }
  const { data } = await config.db.from("user_profiles").select("id")
    .eq("id", user.id).eq("tenant_id", TEST_TENANT_ID).eq("is_active", true).eq("role", "admin").maybeSingle();
  if (!data) throw new CheckoutError("Acceso no autorizado.", 403);
  return user;
}

export async function limit(config: TestConfig, key: string, max: number) {
  const hash = createHash("sha256").update(config.BETEL_TEST_SECRET + ":" + key).digest("hex");
  const { data, error } = await config.db.rpc("checkout_rate_limit", { p_key: hash, p_limit: max });
  if (error) throw new CheckoutError("No se pudo verificar la solicitud.");
  if (!data) throw new CheckoutError("Hay demasiados intentos. Espera un minuto.", 429);
}

export async function provider(config: TestConfig, path: string, init: RequestInit = {}) {
  if (!config.BETEL_MP_TEST_ACCESS_TOKEN || !config.BETEL_MP_TEST_SELLER_ID ||
    !config.BETEL_MP_TEST_WEBHOOK_SECRET) {
    throw new CheckoutError("Falta conectar Mercado Pago de prueba.");
  }
  const response = await fetch("https://api.mercadopago.com" + path, {
    ...init,
    headers: {
      ...init.headers, Authorization: "Bearer " + config.BETEL_MP_TEST_ACCESS_TOKEN,
      "Content-Type": "application/json", Accept: "application/json"
    },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    let codes: string[] = [];
    let fields: string[] = [];
    try {
      const body: unknown = await response.json();
      const diagnostic = JSON.stringify(body);
      fields = ["auto_return", "success_url", "failure_url", "pending_url", "expiration_time", "external_code", "title", "unit_price", "payer", "email", "not_allowed_types", "max_installments", "capture_mode", "processing_mode", "total_amount"]
        .filter((field) => diagnostic.includes(field));
      const parsed = z.object({ error: z.string().optional(), code: z.union([z.string(), z.number()]).optional(),
        errors: z.array(z.object({ code: z.union([z.string(), z.number()]).optional() })).optional() }).safeParse(body);
      if (parsed.success) codes = [parsed.data.error, parsed.data.code, ...(parsed.data.errors || []).map((e) => e.code)]
        .filter((v): v is string | number => v !== undefined).map(String).filter((v) => /^[a-zA-Z0-9_.-]{1,80}$/.test(v));
    } catch { /* Never log the response body, credentials, or buyer data. */ }
    console.error("Mercado Pago test request failed", { endpoint: path.split("?")[0].replace(/\/ORDTST[^/]+/g, "/[order]"), status: response.status, codes, fields });
    throw new CheckoutError("Mercado Pago no pudo completar la solicitud. Conserva tu pedido y vuelve a consultar.", 502);
  }
  return response.json();
}

const testSellerSchema = z.object({
    id: z.union([z.number(), z.string()]).transform(String),
    site_id: z.literal("MLM"),
    tags: z.array(z.string()).refine((tags) => tags.includes("test_user")),
});

async function lookupTestSeller(token: string) {
  const response = await fetch("https://api.mercadopago.com/users/me", {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new CheckoutError("Mercado Pago no verificó al vendedor de prueba.");
  return testSellerSchema.parse(await response.json()).id;
}

export async function assertTestSeller(config: TestConfig) {
  const seller = testSellerSchema.parse(await provider(config, "/users/me"));
  if (seller.id !== config.BETEL_MP_TEST_SELLER_ID) throw new CheckoutError("La cuenta de prueba no coincide.");
  return seller.id;
}

export async function getOrder(config: TestConfig, id: string) {
  const { data, error } = await config.db.from("checkout_orders").select("*")
    .eq("id", id).eq("tenant_id", TEST_TENANT_ID).maybeSingle();
  if (error) throw new CheckoutError("No se pudo consultar el pedido.");
  if (!data) throw new CheckoutError("Pedido no encontrado.", 404);
  return data as CheckoutOrder;
}

export async function createProviderOrder(config: TestConfig, order: CheckoutOrder) {
  const sellerId = await assertTestSeller(config);
  if (order.provider_id) return order;
  const token = privateToken(order.id, config.BETEL_TEST_SECRET);
  const returnUrl = config.origin + "/catalogo/betel-pruebas/pedido/" + order.id + "#" + token;
  const methods = z.array(z.object({ id: z.string(), payment_type_id: z.string() }))
    .parse(await provider(config, "/v1/payment_methods"));
  const allowed = new Set(["credit_card", "debit_card"]);
  const excluded = [...new Set(methods.filter((method) => !allowed.has(method.payment_type_id))
    .map((method) => method.payment_type_id === "digital_wallet" ? "wallet" : method.payment_type_id))];
  const items = order.items.map((item) => ({
    title: item.title, quantity: item.quantity,
    unit_price: (item.unitCents / 100).toFixed(2),
  }));
  if (order.shipping_cents) items.push({
    title: "Envio de prueba", quantity: 1, unit_price: (order.shipping_cents / 100).toFixed(2),
  });
  const result = validateProviderOrder(await provider(config, "/v1/orders", {
    method: "POST",
    headers: { "X-Idempotency-Key": order.id },
    body: JSON.stringify({
      type: "online", processing_mode: "manual", capture_mode: "automatic",
      total_amount: (order.total_cents / 100).toFixed(2), external_reference: order.id,
      expiration_time: "PT30M",
      payer: { email: order.buyer.email },
      items,
      config: {
        online: { success_url: returnUrl, failure_url: returnUrl, pending_url: returnUrl, auto_return: "all" },
        payment_method: { not_allowed_types: excluded, max_installments: 1 },
      },
    }),
  }), order, sellerId);
  if (!result.checkout_url) throw new CheckoutError("No se recibio la direccion del pago.");
  const checkoutUrl = validateCheckoutUrl(result.checkout_url, result.id);
  const { error } = await config.db.from("checkout_orders")
    .update({ provider_id: result.id, checkout_url: checkoutUrl })
    .eq("id", order.id).eq("tenant_id", TEST_TENANT_ID).is("provider_id", null);
  if (error) throw new CheckoutError("No se pudo guardar la referencia. Reintenta desde el mismo pedido.");
  return getOrder(config, order.id);
}

export async function reconcile(config: TestConfig, order: CheckoutOrder, webhook = false, requirePaid = false) {
  if (!order.provider_id) return order;
  const sellerId = await assertTestSeller(config);
  const payment = validateProviderOrder(
    await provider(config, "/v1/orders/" + order.provider_id), order, sellerId,
  );
  let status = "pending";
  if (payment.status === "processed" && payment.status_detail === "accredited") status = "paid";
  else if (payment.status_detail === "partially_refunded") status = "partially_refunded";
  else if (payment.status === "refunded") status = "refunded";
  else if (payment.status === "canceled") status = "cancelled";
  else if (payment.status === "failed") status = "rejected";
  else if (payment.status === "charged_back") status = "review";
  if (!payment.last_updated_date) throw new CheckoutError("Falta la fecha de confirmacion de Mercado Pago.");
  const { error } = await config.db.rpc("checkout_apply_payment", {
    p_id: order.id, p_provider_id: payment.id, p_status: status,
    p_updated_at: payment.last_updated_date, p_webhook: webhook,
  });
  if (error) throw new CheckoutError("El pedido requiere revision. Conserva su folio.");
  if (requirePaid && status !== "paid") throw new CheckoutError("Mercado Pago no confirma un pago aprobado para enviar este pedido.", 409);
  return getOrder(config, order.id);
}

export async function cancelTestOrder(config: TestConfig, order: CheckoutOrder) {
  // Resolve an uncertain creation using the original idempotency key first.
  const bound = order.provider_id ? order : await createProviderOrder(config, order);
  const current = await reconcile(config, bound);
  if (current.status !== "pending") return current;
  try {
    await provider(config, "/v1/orders/" + current.provider_id + "/cancel", {
      method: "POST", headers: { "X-Idempotency-Key": randomUUID() },
    });
  } catch {
    // The buyer could have paid concurrently. Query the authoritative resource.
  }
  const final = await reconcile(config, current);
  if (final.status === "pending") throw new CheckoutError("Mercado Pago aun no confirma la cancelacion. La reserva sigue protegida.", 409);
  return final;
}

export async function publicOrder(config: TestConfig, order: CheckoutOrder) {
  const variantIds = [...new Set(order.items.map((item) => item.variantId))];
  const { data } = await config.db.from("variantes_producto")
    .select("id, imagenes_variante(url,is_primary,sort_order), productos!inner(tenant_id,image_url,imagenes_producto(url,is_primary,sort_order))")
    .eq("tenant_id", TEST_TENANT_ID).eq("productos.tenant_id", TEST_TENANT_ID).in("id", variantIds);
  type Photo = { url: string; is_primary: boolean; sort_order: number };
  function firstPhoto(photos: Photo[]) {
    return [...photos].sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order)[0]?.url;
  }
  const photos = new Map((data ?? []).map((variant) => {
    const product = Array.isArray(variant.productos) ? variant.productos[0] : variant.productos;
    const url = firstPhoto(variant.imagenes_variante ?? []) || firstPhoto(product?.imagenes_producto ?? []) || product?.image_url;
    return [variant.id, typeof url === "string" && /^https:\/\//.test(url) ? url : null];
  }));
  const { name, street, exterior, interior, neighborhood, city, state, postalCode } = order.buyer;
  return {
    id: order.id, status: order.status, items: order.items.map((item) => ({ ...item, imageUrl: photos.get(item.variantId) ?? null })), subtotalCents: order.subtotal_cents,
    shippingCents: order.shipping_cents, totalCents: order.total_cents,
    fulfillment: order.fulfillment, tracking: order.tracking, webhookVerified: order.webhook_verified,
    buyer: { name, street, exterior, interior, neighborhood, city, state, postalCode },
  };
}
