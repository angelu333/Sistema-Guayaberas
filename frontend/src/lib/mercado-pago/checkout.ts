import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient as createDatabase } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { encryptSandboxCredentials, decryptSandboxCredentials } from "./sandbox-crypto";
import { checkoutStores, type CheckoutTarget } from "./storefront";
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

function database(url: string, serviceKey: string) {
  return createDatabase(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export type CheckoutMode = "test" | "live";

export type CheckoutConfig = {
  mode: CheckoutMode;
  origin: string;
  tenantId: string;
  slug: string;
  secret: string;
  cronSecret?: string;
  credentialKey?: string;
  pilotKey?: string;
  adminIds?: string[];
  accessToken?: string;
  sellerId?: string;
  webhookSecret?: string;
  db: ReturnType<typeof database>;
};

function checkoutOrigin(value: string) {
  const url = new URL(value);
  return url.protocol === "https:" && url.href === url.origin + "/" ? url.origin : null;
}

export function checkoutConfig(target: CheckoutTarget = "test"): CheckoutConfig | null {
  if (target !== "test") {
    const prefix = target === "avaris" ? "AVARIS" : "BETEL";
    const parsed = z.object({
      enabled: z.literal("enabled"),
      origin: z.url(),
      secret: z.string().min(43),
      cronSecret: z.string().min(43),
      credentialKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
      pilotKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
      sellerId: z.string().regex(/^[1-9]\d*$/),
      supabaseUrl: z.url(),
      serviceKey: z.string().min(1),
    }).safeParse({
      enabled: process.env[`${prefix}_LIVE_CHECKOUT`],
      origin: process.env[`${prefix}_LIVE_ORIGIN`],
      secret: process.env[`${prefix}_LIVE_SECRET`],
      cronSecret: process.env[`${prefix}_LIVE_CRON_SECRET`],
      credentialKey: process.env[`${prefix}_LIVE_CREDENTIAL_KEY`],
      pilotKey: process.env[`${prefix}_LIVE_PILOT_KEY`],
      sellerId: process.env[`${prefix}_MP_LIVE_SELLER_ID`],
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    });
    if (!parsed.success) return null;
    const env = parsed.data;
    const origin = checkoutOrigin(env.origin);
    if (!origin) return null;
    const { tenantId, slug } = checkoutStores[target];
    return {
      mode: "live", origin, tenantId, slug, secret: env.secret, cronSecret: env.cronSecret,
      credentialKey: env.credentialKey, sellerId: env.sellerId, pilotKey: env.pilotKey,
      db: database(env.supabaseUrl, env.serviceKey),
    };
  }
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
    BETEL_TEST_CREDENTIAL_KEY: z.string().trim().regex(/^[A-Za-z0-9+/]{43}=$/).optional(),
  }).safeParse(process.env);
  if (!parsed.success) return null;
  const env = parsed.data;
  const origin = checkoutOrigin(env.BETEL_TEST_ORIGIN);
  if (!origin) return null;
  return {
    mode: "test", origin, tenantId: TEST_TENANT_ID, slug: TEST_SLUG, secret: env.BETEL_TEST_SECRET,
    adminIds: env.BETEL_TEST_ADMIN_IDS, cronSecret: env.BETEL_TEST_CRON_SECRET,
    credentialKey: env.BETEL_TEST_CREDENTIAL_KEY, accessToken: env.BETEL_MP_TEST_ACCESS_TOKEN,
    sellerId: env.BETEL_MP_TEST_SELLER_ID, webhookSecret: env.BETEL_MP_TEST_WEBHOOK_SECRET,
    db: database(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

export function canStartCheckout(config: CheckoutConfig, candidate: string | null) {
  if (config.mode !== "live" || !config.pilotKey) return true;
  return Boolean(candidate && /^[A-Za-z0-9_-]{43}$/.test(candidate)
    && timingSafeEqual(Buffer.from(candidate), Buffer.from(config.pilotKey)));
}

export const credentialsSchema = z.object({
  accessToken: z.string().trim().regex(/^[A-Za-z0-9_-]{24,512}$/),
  webhookSecret: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
}).strict();

const storedCredentials = credentialsSchema.extend({ sellerId: z.string().regex(/^[1-9]\d*$/) });

export function installationTable(mode: CheckoutMode) {
  return mode === "live" ? "checkout_live_installation" : "checkout_test_installation";
}

function credentialColumn(mode: CheckoutMode) {
  return mode === "live" ? "mp_live_credentials" : "mp_test_credentials";
}

function credentialsContext(config: CheckoutConfig) {
  return "betel:checkout:" + config.mode + ":" + config.tenantId;
}

async function credentialEnvelope(config: CheckoutConfig) {
  if (!config.credentialKey) return null;
  const column = credentialColumn(config.mode);
  const { data, error } = await config.db.from(installationTable(config.mode))
    .select(column).eq("tenant_id", config.tenantId).single();
  if (error || !data) throw new CheckoutError("No se pudo cargar la conexión de Mercado Pago.");
  return (data as Record<string, string | null>)[column];
}

export async function checkoutWithConnection(config: CheckoutConfig): Promise<CheckoutConfig> {
  if (config.mode === "test" && (config.accessToken || config.credentialKey)) {
    const { data, error } = await config.db.from("checkout_test_installation")
      .select("mp_connection_disabled").eq("tenant_id", config.tenantId).single();
    if (error || !data) throw new CheckoutError("No se pudo cargar la conexión de Mercado Pago.");
    if (data.mp_connection_disabled) return { ...config, accessToken: undefined, sellerId: undefined, webhookSecret: undefined };
  }
  const envelope = await credentialEnvelope(config);
  if (!envelope || !config.credentialKey) return config;
  const credentials = storedCredentials.parse(decryptSandboxCredentials(
    Buffer.from(config.credentialKey, "base64"), credentialsContext(config), envelope,
  ));
  if (config.sellerId && credentials.sellerId !== config.sellerId) {
    throw new CheckoutError("La cuenta de Mercado Pago no coincide con la autorizada.");
  }
  return { ...config, ...credentials };
}

export async function saveConnection(config: CheckoutConfig, credentials: z.infer<typeof credentialsSchema>) {
  if (!config.credentialKey) throw new CheckoutError("La captura de credenciales aún no está habilitada.", 409);
  const key = Buffer.from(config.credentialKey, "base64");
  const previous = await credentialEnvelope(config);
  const expected = config.sellerId ?? (previous ? storedCredentials.parse(
    decryptSandboxCredentials(key, credentialsContext(config), previous),
  ).sellerId : undefined);
  let sellerId: string;
  try { sellerId = await lookupSeller(credentials.accessToken, config.mode); }
  catch { throw new CheckoutError("No se pudo verificar al vendedor en México. Revisa el entorno y el Access Token.", 400); }
  if (expected && sellerId !== expected) throw new CheckoutError("Usa la cuenta de Mercado Pago autorizada para esta tienda.", 409);
  const encrypted = encryptSandboxCredentials(key, credentialsContext(config), { ...credentials, sellerId });
  const column = credentialColumn(config.mode);
  const update = config.db.from(installationTable(config.mode)).update({
    [column]: encrypted, ...(config.mode === "test" ? { mp_connection_disabled: false } : {}),
  }).eq("tenant_id", config.tenantId);
  const { data, error } = await (previous ? update.eq(column, previous) : update.is(column, null)).select("tenant_id").maybeSingle();
  if (error || !data) throw new CheckoutError("No se pudo guardar la conexión. Vuelve a intentarlo.", 409);
  return sellerId;
}

export async function checkoutInstallation(config: CheckoutConfig) {
  const fields = "tenant_id,location_id,shipping_cents,accepting_orders";
  const { data, error } = await config.db.from(installationTable(config.mode))
    .select(config.mode === "live" ? fields : fields + ",postal_codes,pos_atomic_ready").eq("tenant_id", config.tenantId).single();
  if (error || !data) throw new CheckoutError("Falta instalar el cobro en línea de esta tienda.");
  const installation = data as unknown as {
    tenant_id: string; location_id: string | null; shipping_cents: number;
    postal_codes?: string[]; accepting_orders: boolean; pos_atomic_ready?: boolean;
  };
  if (config.mode === "test" && !installation.pos_atomic_ready) throw new CheckoutError("Falta completar la proteccion del POS de prueba.");
  const { data: tenant } = await config.db.from("tenants")
    .select("id").eq("id", config.tenantId).eq("slug", config.slug).eq("is_active", true).maybeSingle();
  if (!tenant) throw new CheckoutError("La tienda no está disponible.");
  return installation;
}

export async function checkoutAdmin(config: CheckoutConfig) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user || (config.mode === "test" && !config.adminIds?.includes(user.id))) {
    throw new CheckoutError("Acceso no autorizado.", 403);
  }
  const { data } = await config.db.from("user_profiles").select("id")
    .eq("id", user.id).eq("tenant_id", config.tenantId).eq("is_active", true).eq("role", "admin").maybeSingle();
  if (!data) throw new CheckoutError("Acceso no autorizado.", 403);
  return user;
}

export async function limit(config: CheckoutConfig, key: string, max: number) {
  const hash = createHash("sha256").update(config.secret + ":" + key).digest("hex");
  const { data, error } = await config.db.rpc("checkout_rate_limit", { p_key: hash, p_limit: max });
  if (error) throw new CheckoutError("No se pudo verificar la solicitud.");
  if (!data) throw new CheckoutError("Hay demasiados intentos. Espera un minuto.", 429);
}

export async function provider(config: CheckoutConfig, path: string, init: RequestInit = {}) {
  if (!config.accessToken || !config.sellerId ||
    !config.webhookSecret) {
    throw new CheckoutError("Falta conectar Mercado Pago.");
  }
  const response = await fetch("https://api.mercadopago.com" + path, {
    ...init,
    headers: {
      ...init.headers, Authorization: "Bearer " + config.accessToken,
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
    console.error("Mercado Pago request failed", { mode: config.mode, endpoint: path.split("?")[0].replace(/\/ORD[^/]+/g, "/[order]"), status: response.status, codes, fields });
    throw new CheckoutError("Mercado Pago no pudo completar la solicitud. Conserva tu pedido y vuelve a consultar.", 502);
  }
  return response.json();
}

const sellerSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  site_id: z.literal("MLM"),
  tags: z.array(z.string()),
});

function validateSeller(value: unknown, mode: CheckoutMode) {
  const seller = sellerSchema.parse(value);
  if (seller.tags.includes("test_user") !== (mode === "test")) {
    throw new CheckoutError("La cuenta de Mercado Pago corresponde a otro entorno.");
  }
  return seller.id;
}

async function lookupSeller(token: string, mode: CheckoutMode) {
  if (mode === "live" && !token.startsWith("APP_USR-")) throw new CheckoutError("Usa un Access Token de producción.");
  const response = await fetch("https://api.mercadopago.com/users/me", {
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new CheckoutError("Mercado Pago no verificó al vendedor.");
  return validateSeller(await response.json(), mode);
}

export async function assertSeller(config: CheckoutConfig) {
  const sellerId = validateSeller(await provider(config, "/users/me"), config.mode);
  if (sellerId !== config.sellerId) throw new CheckoutError("La cuenta de Mercado Pago no coincide.");
  return sellerId;
}

export async function getOrder(config: CheckoutConfig, id: string) {
  const { data, error } = await config.db.from("checkout_orders").select("*")
    .eq("id", id).eq("tenant_id", config.tenantId).maybeSingle();
  if (error) throw new CheckoutError("No se pudo consultar el pedido.");
  if (!data) throw new CheckoutError("Pedido no encontrado.", 404);
  return data as CheckoutOrder;
}

export async function createProviderOrder(config: CheckoutConfig, order: CheckoutOrder) {
  if (order.tenant_id !== config.tenantId) throw new CheckoutError("El pedido pertenece a otra tienda.");
  const sellerId = await assertSeller(config);
  if (order.provider_id) return order;
  if (config.mode === "live" && Date.now() - Date.parse(order.created_at) > 30 * 60 * 1000) {
    throw new CheckoutError("Este intento necesita revisión. Conserva el folio.", 503);
  }
  const returnUrl = privateOrderUrl(config, order.id);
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
    title: config.mode === "live" ? "Envío" : "Envio de prueba", quantity: 1, unit_price: (order.shipping_cents / 100).toFixed(2),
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
  }), order, sellerId, config.mode === "live");
  if (!result.checkout_url) throw new CheckoutError("No se recibio la direccion del pago.");
  const checkoutUrl = validateCheckoutUrl(result.checkout_url, result.id);
  const { error } = await config.db.from("checkout_orders")
    .update({ provider_id: result.id, checkout_url: checkoutUrl })
    .eq("id", order.id).eq("tenant_id", config.tenantId).is("provider_id", null);
  if (error) throw new CheckoutError("No se pudo guardar la referencia. Reintenta desde el mismo pedido.");
  return getOrder(config, order.id);
}

export async function reconcile(config: CheckoutConfig, order: CheckoutOrder, webhook = false, requirePaid = false) {
  if (order.tenant_id !== config.tenantId) throw new CheckoutError("El pedido pertenece a otra tienda.");
  if (!order.provider_id) return order;
  const sellerId = await assertSeller(config);
  const payment = validateProviderOrder(
    await provider(config, "/v1/orders/" + order.provider_id), order, sellerId, config.mode === "live",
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

export async function cancelOrder(config: CheckoutConfig, order: CheckoutOrder) {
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

export function privateOrderUrl(config: Pick<CheckoutConfig, "origin" | "slug" | "secret">, id: string) {
  return config.origin + "/catalogo/" + config.slug + "/pedido/" + id + "#" + privateToken(id, config.secret);
}

export async function publicOrder(config: CheckoutConfig, order: CheckoutOrder) {
  const variantIds = [...new Set(order.items.map((item) => item.variantId))];
  const { data } = await config.db.from("variantes_producto")
    .select("id, colores(name), tallas(name), imagenes_variante(url,is_primary,sort_order), productos!inner(tenant_id,image_url,imagenes_producto(url,is_primary,sort_order))")
    .eq("tenant_id", config.tenantId).eq("productos.tenant_id", config.tenantId).in("id", variantIds);
  type Photo = { url: string; is_primary: boolean; sort_order: number };
  function firstPhoto(photos: Photo[]) {
    return [...photos].sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.sort_order - b.sort_order)[0]?.url;
  }
  const variants = new Map((data ?? []).map((variant) => {
    const product = Array.isArray(variant.productos) ? variant.productos[0] : variant.productos;
    const url = firstPhoto(variant.imagenes_variante ?? []) || firstPhoto(product?.imagenes_producto ?? []) || product?.image_url;
    const color = Array.isArray(variant.colores) ? variant.colores[0] : variant.colores;
    const size = Array.isArray(variant.tallas) ? variant.tallas[0] : variant.tallas;
    return [variant.id, {
      imageUrl: typeof url === "string" && /^https:\/\//.test(url) ? url : null,
      color: color?.name ?? null,
      size: size?.name ?? null,
    }];
  }));
  const { name, street, exterior, interior, neighborhood, city, state, postalCode } = order.buyer;
  return {
    id: order.id, status: order.status, items: order.items.map((item) => ({
      ...item, ...(variants.get(item.variantId) ?? { imageUrl: null, color: null, size: null }),
    })), subtotalCents: order.subtotal_cents,
    shippingCents: order.shipping_cents, totalCents: order.total_cents,
    fulfillment: order.fulfillment, tracking: order.tracking, carrier: order.carrier ?? null, webhookVerified: order.webhook_verified,
    buyer: { name, street, exterior, interior, neighborhood, city, state, postalCode },
  };
}
