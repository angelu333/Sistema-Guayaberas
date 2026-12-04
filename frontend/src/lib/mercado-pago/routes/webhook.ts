import type { CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { NextRequest, NextResponse } from "next/server";
import {
  checkoutConfig, checkoutHeaders, checkoutInstallation, getOrder, reconcile, limit, checkoutWithConnection,
} from "@/lib/mercado-pago/checkout";
import { liveProviderOrderId, providerOrderId, verifyWebhook } from "@/lib/mercado-pago/checkout-validation";

export async function POST(target: CheckoutTarget, req: NextRequest) {
  const config = checkoutConfig(target);
  const rawId = req.nextUrl.searchParams.get("data.id") ?? "";
  const id = rawId.toUpperCase();
  const signature = req.headers.get("x-signature");
  const requestId = req.headers.get("x-request-id");
  if (!config || req.nextUrl.origin !== config.origin || !(target !== "test" ? liveProviderOrderId : providerOrderId).safeParse(id).success ||
    req.nextUrl.searchParams.getAll("data.id").length !== 1 || !signature || !requestId) {
    return new NextResponse(null, { status: 401, headers: checkoutHeaders });
  }
  try {
    const connected = await checkoutWithConnection(config);
    if (!connected.webhookSecret || !verifyWebhook(signature, requestId, rawId, connected.webhookSecret)) {
      return new NextResponse(null, { status: 401, headers: checkoutHeaders });
    }
    await checkoutInstallation(config);
    await limit(config, "webhook:" + id, 30);
    const { data, error } = await config.db.from("checkout_orders").select("id")
      .eq("provider_id", id).eq("tenant_id", config.tenantId).maybeSingle();
    if (error) throw error;
    // Retry if the notification arrived between provider creation and saving its ID.
    if (!data) return new NextResponse(null, { status: 503, headers: checkoutHeaders });
    await reconcile(connected, await getOrder(connected, data.id), true);
    return NextResponse.json({ received: true }, { headers: checkoutHeaders });
  } catch {
    return new NextResponse(null, { status: 503, headers: checkoutHeaders });
  }
}
