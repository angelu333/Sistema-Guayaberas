import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { TEST_TENANT_ID, LIVE_TENANT_ID, MAX_CHECKOUT_ITEM_QUANTITY } from "./storefront";

export { TEST_TENANT_ID, TEST_SLUG } from "./storefront";
export const providerOrderId = z.string().regex(/^ORDTST[A-Z0-9]+$/);
export const liveProviderOrderId = z.string().regex(/^ORD(?!TST)[A-Z0-9]{1,77}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
export const buyerSchema = z.object({
  name: text(120),
  email: z.email().max(160),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{10,20}$/),
  postalCode: z.string().regex(/^\d{5}$/),
  state: text(80),
  city: text(80),
  neighborhood: text(100),
  street: text(120),
  exterior: text(20),
  interior: z.string().trim().max(20).default(""),
  references: z.string().trim().max(250).default(""),
}).strict();
const purchase = z.object({
  id: z.uuid(),
  tenantId: z.literal(TEST_TENANT_ID),
  expectedTotalCents: z.int().min(1).max(11000000),
  buyer: buyerSchema,
  items: z.array(z.object({
    variantId: z.uuid(), quantity: z.int().min(1).max(MAX_CHECKOUT_ITEM_QUANTITY),
  }).strict()).min(1).max(30),
}).strict();
export const purchaseSchema = purchase;
export function purchaseSchemaForTenant(tenantId: string) {
  return purchase.extend({ tenantId: z.literal(tenantId) });
}
export const livePurchaseSchema = purchaseSchemaForTenant(LIVE_TENANT_ID);

export type Buyer = z.infer<typeof buyerSchema>;
export type CheckoutItem = { variantId: string; title: string; unitCents: number; quantity: number };
export type CheckoutOrder = {
  id: string; tenant_id: string; location_id: string; buyer: Buyer;
  items: CheckoutItem[]; subtotal_cents: number; shipping_cents: number; total_cents: number;
  provider_id: string | null; checkout_url: string | null; status: string; sale_id: string | null;
  fulfillment: string; tracking: string; carrier?: string | null; created_at: string; webhook_verified: boolean;
};

export function privateToken(id: string, secret: string) {
  return createHmac("sha256", secret).update("betel-checkout:" + id).digest("base64url");
}
export function validToken(id: string, token: string, secret: string) {
  const expected = privateToken(id, secret);
  return token.length === expected.length && /^[A-Za-z0-9_-]+$/.test(token) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export function validateProviderOrder(value: unknown, order: CheckoutOrder, sellerId: string, live = false) {
  const parsed = z.object({
    id: live ? liveProviderOrderId : providerOrderId,
    external_reference: z.string(),
    user_id: z.union([z.string(), z.number()]).transform(String),
    currency: z.literal("MXN"),
    country_code: z.literal("MEX"),
    total_amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
    total_paid_amount: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    status: z.string(),
    status_detail: z.string().nullish().transform((value) => value ?? ""),
    last_updated_date: z.iso.datetime({ offset: true }).optional(),
    checkout_url: z.url().optional(),
  }).parse(value);
  if (parsed.user_id !== sellerId || parsed.external_reference !== order.id ||
    Math.round(Number(parsed.total_amount) * 100) !== order.total_cents ||
    (order.provider_id && parsed.id !== order.provider_id)) {
    throw new Error("El cobro no coincide con el pedido");
  }
  if (parsed.status === "processed" && parsed.status_detail === "accredited" &&
    Math.round(Number(parsed.total_paid_amount) * 100) !== order.total_cents) {
    throw new Error("El pago no cubre el total");
  }
  return parsed;
}

export function validateCheckoutUrl(value: string, id: string) {
  const url = new URL(value);
  if (url.origin !== "https://www.mercadopago.com.mx" || url.username || url.password ||
    url.pathname !== "/checkout/v1/redirect" || url.searchParams.get("order_id") !== id) {
    throw new Error("Direccion de pago no valida");
  }
  return url.href;
}

export function verifyWebhook(signature: string, requestId: string, id: string, secret: string) {
  const parts = signature.split(",").map((part) => part.trim().split("="));
  const ts = parts.find(([name]) => name === "ts")?.[1];
  const hashes = parts.filter(([name]) => name === "v1").map(([, hash]) => hash);
  if (!ts || !/^\d{1,16}$/.test(ts) || !requestId || requestId.length > 200) return false;
  const manifest = `id:${id.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  return hashes.some((hash) => /^[a-fA-F0-9]{64}$/.test(hash) &&
    timingSafeEqual(Buffer.from(hash.toLowerCase()), Buffer.from(expected)));
}
