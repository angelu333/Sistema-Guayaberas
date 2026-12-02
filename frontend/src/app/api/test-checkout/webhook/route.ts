import { NextRequest, NextResponse } from "next/server";
import {
  checkoutConfig, checkoutHeaders, testInstallation, getOrder, reconcile, limit, checkoutWithTestConnection,
} from "@/lib/mercado-pago/checkout";
import { providerOrderId, TEST_TENANT_ID, verifyWebhook } from "@/lib/mercado-pago/checkout-validation";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const config = checkoutConfig();
  const rawId = req.nextUrl.searchParams.get("data.id") ?? "";
  const id = rawId.toUpperCase();
  const signature = req.headers.get("x-signature");
  const requestId = req.headers.get("x-request-id");
  if (!config || !providerOrderId.safeParse(id).success ||
    req.nextUrl.searchParams.getAll("data.id").length !== 1 || !signature || !requestId) {
    return new NextResponse(null, { status: 401, headers: checkoutHeaders });
  }
  try {
    const connected = await checkoutWithTestConnection(config);
    if (!connected.BETEL_MP_TEST_WEBHOOK_SECRET || !verifyWebhook(signature, requestId, rawId, connected.BETEL_MP_TEST_WEBHOOK_SECRET)) {
      return new NextResponse(null, { status: 401, headers: checkoutHeaders });
    }
    await testInstallation(config);
    await limit(config, "webhook:" + id, 30);
    const { data, error } = await config.db.from("checkout_orders").select("id")
      .eq("provider_id", id).eq("tenant_id", TEST_TENANT_ID).maybeSingle();
    if (error) throw error;
    // Retry if the notification arrived between provider creation and saving its ID.
    if (!data) return new NextResponse(null, { status: 503, headers: checkoutHeaders });
    await reconcile(connected, await getOrder(connected, data.id), true);
    return NextResponse.json({ received: true }, { headers: checkoutHeaders });
  } catch {
    return new NextResponse(null, { status: 503, headers: checkoutHeaders });
  }
}
