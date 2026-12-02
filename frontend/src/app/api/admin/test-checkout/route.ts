import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  checkoutConfig, checkoutHeaders, CheckoutError, testAdmin, testInstallation,
  getOrder, reconcile, assertTestSeller, createProviderOrder, cancelTestOrder,
  checkoutWithTestConnection, saveTestConnection, testCredentialsSchema, limit,
} from "@/lib/mercado-pago/checkout";
import { TEST_TENANT_ID } from "@/lib/mercado-pago/checkout-validation";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const config = checkoutConfig();
  if (!config || req.nextUrl.origin !== config.origin) return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  try {
    await testAdmin(config);
    const installation = await testInstallation(config);
    const view = req.nextUrl.searchParams.get("view");
    const { data, error } = view === "settings" ? { data: [], error: null } : await config.db.from("checkout_orders")
      .select("id,buyer,items,total_cents,shipping_cents,status,fulfillment,tracking,created_at,webhook_verified")
      .eq("tenant_id", TEST_TENANT_ID).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    let sellerId: string | null = null;
    if (view !== "orders") {
      try { sellerId = await assertTestSeller(await checkoutWithTestConnection(config)); } catch { /* Configuration is shown as pending. */ }
    }
    return NextResponse.json({ installation, sellerId, orders: data, canConnect: Boolean(config.BETEL_TEST_CREDENTIAL_KEY),
      webhookUrl: config.origin + "/api/test-checkout/webhook" }, { headers: checkoutHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof CheckoutError ? error.message : "No se pudo cargar el panel." },
      { status: error instanceof CheckoutError ? error.status : 503, headers: checkoutHeaders });
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("connect"), credentials: testCredentialsSchema }).strict(),
  z.object({ action: z.literal("reconcile"), id: z.uuid() }).strict(),
  z.object({ action: z.literal("cancel"), id: z.uuid() }).strict(),
  z.object({
    action: z.literal("fulfillment"), id: z.uuid(),
    fulfillment: z.enum(["shipped", "delivered"]), tracking: z.string().trim().min(1).max(120),
  }).strict(),
  z.object({
    action: z.literal("settings"), accepting: z.boolean(),
    shippingCents: z.int().min(0).max(100000),
    postalCodes: z.array(z.string().regex(/^\d{5}$/)).min(1).max(100),
  }).strict(),
]);

export async function POST(req: NextRequest) {
  const config = checkoutConfig();
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    const admin = await testAdmin(config);
    await testInstallation(config);
    if (Number(req.headers.get("content-length") || 0) > 4096) throw new CheckoutError("Solicitud demasiado grande.", 413);
    const raw = await req.text();
    if (raw.length > 4096) throw new CheckoutError("Solicitud demasiado grande.", 413);
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { throw new CheckoutError("Revisa los datos.", 400); }
    const action = actionSchema.safeParse(payload);
    if (!action.success) throw new CheckoutError("Revisa los datos.", 400);
    const body = action.data;
    if (body.action === "connect") {
      await limit(config, "test-connect:" + admin.id, 8);
      const sellerId = await saveTestConnection(config, body.credentials);
      return NextResponse.json({ ok: true, sellerId }, { headers: checkoutHeaders });
    }
    if (body.action === "settings") {
      const { error } = await config.db.from("checkout_test_installation").update({
        accepting_orders: body.accepting, shipping_cents: body.shippingCents, postal_codes: [...new Set(body.postalCodes)],
      }).eq("tenant_id", TEST_TENANT_ID);
      if (error) throw error;
    } else {
      const stored = await getOrder(config, body.id);
      if (body.action === "fulfillment" && (!stored.provider_id || stored.status !== "paid" || !stored.sale_id)) {
        throw new CheckoutError("El pedido debe tener un pago confirmado antes de registrar el envío.", 409);
      }
      const connected = await checkoutWithTestConnection(config);
      const bound = stored.provider_id ? stored : await createProviderOrder(connected, stored);
      const order = body.action === "cancel" ? await cancelTestOrder(connected, bound) : await reconcile(connected, bound, false, body.action === "fulfillment");
      if (body.action === "fulfillment") {
        // reconcile() just verified the payment against the provider's API.
        if (order.status !== "paid" || !order.sale_id ||
          (body.fulfillment === "delivered" && order.fulfillment !== "shipped") ||
          (body.fulfillment === "shipped" && order.fulfillment !== "preparing")) {
          throw new CheckoutError("Verifica el pago y el estado del envio antes de continuar.", 409);
        }
        const { error, data } = await config.db.from("checkout_orders")
          .update({ fulfillment: body.fulfillment, tracking: body.tracking })
          .eq("id", body.id).eq("tenant_id", TEST_TENANT_ID)
          .eq("status", "paid").eq("sale_id", order.sale_id).eq("fulfillment", order.fulfillment).select("id").maybeSingle();
        if (error || !data) throw new CheckoutError("El pedido cambio. Actualiza la pantalla.", 409);
      }
    }
    return NextResponse.json({ ok: true }, { headers: checkoutHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof CheckoutError ? error.message : "No se pudo guardar el cambio." },
      { status: error instanceof CheckoutError ? error.status : 503, headers: checkoutHeaders });
  }
}
