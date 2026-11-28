import { NextRequest, NextResponse } from "next/server";
import {
  checkoutConfig, checkoutHeaders, testInstallation, getOrder, reconcile, limit,
} from "@/lib/mercado-pago/checkout";
import { providerOrderId, TEST_TENANT_ID, verifyWebhook } from "@/lib/mercado-pago/checkout-validation";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const config = checkoutConfig();
  const rawId = req.nextUrl.searchParams.get("data.id") ?? "";
  const id = rawId.toUpperCase();
  const signatureValid = !!config?.BETEL_MP_TEST_WEBHOOK_SECRET && verifyWebhook(
    req.headers.get("x-signature") ?? "", req.headers.get("x-request-id") ?? "",
    rawId, config.BETEL_MP_TEST_WEBHOOK_SECRET,
  );
  if (!config?.BETEL_MP_TEST_WEBHOOK_SECRET || !providerOrderId.safeParse(id).success ||
    req.nextUrl.searchParams.getAll("data.id").length !== 1 ||
    !signatureValid) {
    console.warn("Test webhook rejected", {
      hasId: Boolean(rawId), testId: providerOrderId.safeParse(id).success,
      hasSignature: req.headers.has("x-signature"), hasRequestId: req.headers.has("x-request-id"), signatureValid,
    });
    return new NextResponse(null, { status: 401, headers: checkoutHeaders });
  }
  try {
    await testInstallation(config);
    await limit(config, "webhook:" + id, 30);
    const { data, error } = await config.db.from("checkout_orders").select("id")
      .eq("provider_id", id).eq("tenant_id", TEST_TENANT_ID).maybeSingle();
    if (error) throw error;
    // Retry if the notification arrived between provider creation and saving its ID.
    if (!data) return new NextResponse(null, { status: 503, headers: checkoutHeaders });
    await reconcile(config, await getOrder(config, data.id), true);
    return NextResponse.json({ received: true }, { headers: checkoutHeaders });
  } catch {
    return new NextResponse(null, { status: 503, headers: checkoutHeaders });
  }
}
