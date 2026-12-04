import { checkoutStores, type CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { createHash } from "node:crypto";
import { ZodError } from "zod";
import { NextRequest, NextResponse } from "next/server";
import {
  checkoutConfig, checkoutHeaders, CheckoutError, checkoutInstallation, assertSeller, limit, createProviderOrder, checkoutWithConnection, canStartCheckout,
} from "@/lib/mercado-pago/checkout";
import { purchaseSchemaForTenant, privateToken, type CheckoutOrder } from "@/lib/mercado-pago/checkout-validation";

export async function GET(target: CheckoutTarget, req: NextRequest) {
  const config = checkoutConfig(target);
  if (!config || req.nextUrl.origin !== config.origin || req.nextUrl.searchParams.get("tenantId") !== config.tenantId ||
    !canStartCheckout(config, req.headers.get("X-Betel-Pilot-Key"))) {
    return NextResponse.json({ enabled: false }, { headers: checkoutHeaders });
  }
  try {
    const installation = await checkoutInstallation(config);
    const connected = await checkoutWithConnection(config);
    return NextResponse.json({
      enabled: installation.accepting_orders && (target === "test" || Boolean(installation.location_id)),
      shippingCents: installation.shipping_cents,
      ...(target === "test" ? { postalCodes: installation.postal_codes } : {}),
      connected: Boolean(connected.accessToken && connected.sellerId && connected.webhookSecret),
    }, { headers: checkoutHeaders });
  } catch {
    return NextResponse.json({ enabled: false }, { headers: checkoutHeaders });
  }
}

export async function POST(target: CheckoutTarget, req: NextRequest) {
  const config = checkoutConfig(target);
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin ||
    !canStartCheckout(config, req.headers.get("X-Betel-Pilot-Key"))) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    if (Number(req.headers.get("content-length") || 0) > 16000) throw new CheckoutError("Solicitud demasiado grande.", 413);
    const raw = await req.text();
    if (raw.length > 16000) throw new CheckoutError("Solicitud demasiado grande.", 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { throw new CheckoutError("Revisa los datos del pedido.", 400); }
    const parsed = purchaseSchemaForTenant(config.tenantId).safeParse(body);
    if (!parsed.success) throw new CheckoutError("Revisa los datos de envio y las cantidades.", 400);
    const purchase = parsed.data;
    await checkoutInstallation(config);
    await limit(config, "create-global", 30);
    await limit(config, "create:" + purchase.buyer.email.toLowerCase(), 5);
    const connected = await checkoutWithConnection(config);
    await assertSeller(connected);
    // Canonical payload binds a retry to the same buyer, address and variants.
    purchase.items.sort((a, b) => a.variantId.localeCompare(b.variantId));
    const requestHash = createHash("sha256").update(JSON.stringify(purchase)).digest("hex");
    const { data, error } = await config.db.rpc(checkoutStores[target].reserve, {
      p_id: purchase.id, p_request_hash: requestHash, p_buyer: purchase.buyer, p_items: purchase.items,
      p_expected_total_cents: purchase.expectedTotalCents,
    }).single();
    if (error) throw new CheckoutError("Actualiza el catálogo y revisa el precio, la existencia y el envío antes de continuar.", 409);
    const stored = data as CheckoutOrder;
    const order = stored.status !== "pending" && target !== "test"
      ? stored : await createProviderOrder(connected, stored);
    return NextResponse.json({
      id: order.id, token: privateToken(order.id, config.secret),
      checkoutUrl: target !== "test" && order.status !== "pending" ? null : order.checkout_url,
    }, { headers: checkoutHeaders });
  } catch (error) {
    const known = error instanceof CheckoutError;
    if (error instanceof ZodError) console.error("Checkout validation failed", error.issues.map((issue) => ({ code: issue.code, path: issue.path.map(String).join(".") })));
    else if (!known) console.error("Checkout unexpected failure", { target, type: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({
      error: known ? error.message : "No se pudo preparar el pago. Reintenta el mismo pedido.",
    }, { status: known ? error.status : 503, headers: checkoutHeaders });
  }
}
