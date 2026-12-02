import { createHash } from "node:crypto";
import { ZodError } from "zod";
import { NextRequest, NextResponse } from "next/server";
import {
  checkoutConfig, checkoutHeaders, CheckoutError, testInstallation, assertTestSeller, limit, createProviderOrder, checkoutWithTestConnection,
} from "@/lib/mercado-pago/checkout";
import { purchaseSchema, privateToken, TEST_TENANT_ID, type CheckoutOrder } from "@/lib/mercado-pago/checkout-validation";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const config = checkoutConfig();
  if (!config || req.nextUrl.origin !== config.origin || req.nextUrl.searchParams.get("tenantId") !== TEST_TENANT_ID) {
    return NextResponse.json({ enabled: false }, { headers: checkoutHeaders });
  }
  try {
    const installation = await testInstallation(config);
    const connected = await checkoutWithTestConnection(config);
    return NextResponse.json({
      enabled: installation.accepting_orders,
      shippingCents: installation.shipping_cents,
      postalCodes: installation.postal_codes,
      connected: Boolean(connected.BETEL_MP_TEST_ACCESS_TOKEN && connected.BETEL_MP_TEST_SELLER_ID && connected.BETEL_MP_TEST_WEBHOOK_SECRET),
    }, { headers: checkoutHeaders });
  } catch {
    return NextResponse.json({ enabled: false }, { headers: checkoutHeaders });
  }
}

export async function POST(req: NextRequest) {
  const config = checkoutConfig();
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    if (Number(req.headers.get("content-length") || 0) > 16000) throw new CheckoutError("Solicitud demasiado grande.", 413);
    const raw = await req.text();
    if (raw.length > 16000) throw new CheckoutError("Solicitud demasiado grande.", 413);
    const parsed = purchaseSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) throw new CheckoutError("Revisa los datos de envio y las cantidades.", 400);
    const purchase = parsed.data;
    await testInstallation(config);
    await limit(config, "create-global", 30);
    await limit(config, "create:" + purchase.buyer.email.toLowerCase(), 5);
    const connected = await checkoutWithTestConnection(config);
    await assertTestSeller(connected);
    // Canonical payload binds a retry to the same buyer, address and variants.
    purchase.items.sort((a, b) => a.variantId.localeCompare(b.variantId));
    const requestHash = createHash("sha256").update(JSON.stringify(purchase)).digest("hex");
    const { data, error } = await config.db.rpc("checkout_reserve", {
      p_id: purchase.id, p_request_hash: requestHash, p_buyer: purchase.buyer, p_items: purchase.items,
      p_expected_total_cents: purchase.expectedTotalCents,
    }).single();
    if (error) throw new CheckoutError("Actualiza el catálogo y revisa el precio, la existencia y el envío antes de continuar.", 409);
    const order = await createProviderOrder(connected, data as CheckoutOrder);
    return NextResponse.json({
      id: order.id, token: privateToken(order.id, config.BETEL_TEST_SECRET), checkoutUrl: order.checkout_url,
    }, { headers: checkoutHeaders });
  } catch (error) {
    const known = error instanceof CheckoutError;
    if (error instanceof ZodError) console.error("Checkout validation failed", error.issues.map((issue) => ({ code: issue.code, path: issue.path.map(String).join(".") })));
    else if (!known) console.error("Checkout unexpected failure", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({
      error: known ? error.message : "No se pudo preparar el pago. Reintenta el mismo pedido.",
    }, { status: known ? error.status : 503, headers: checkoutHeaders });
  }
}
