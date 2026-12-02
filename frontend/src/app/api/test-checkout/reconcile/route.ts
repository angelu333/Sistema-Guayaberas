import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkoutConfig, checkoutHeaders, getOrder, reconcile, testInstallation, checkoutWithTestConnection } from "@/lib/mercado-pago/checkout";
import { TEST_TENANT_ID } from "@/lib/mercado-pago/checkout-validation";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const config = checkoutConfig();
  const expected = config?.BETEL_TEST_CRON_SECRET ? "Bearer " + config.BETEL_TEST_CRON_SECRET : "";
  const received = req.headers.get("authorization") ?? "";
  if (!expected || Buffer.byteLength(received) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(received), Buffer.from(expected))) {
    return new NextResponse(null, { status: 401, headers: checkoutHeaders });
  }
  try {
    await testInstallation(config!);
    const connected = await checkoutWithTestConnection(config!);
    const { data, error } = await config!.db.from("checkout_orders").select("id")
      .eq("tenant_id", TEST_TENANT_ID).not("provider_id", "is", null)
      .in("status", ["pending", "paid", "partially_refunded"])
      .order("checked_at").limit(10);
    if (error) throw error;
    let processed = 0;
    for (const row of data ?? []) {
      try { await reconcile(connected, await getOrder(connected, row.id)); processed++; } catch { /* Retried by next run. */ }
    }
    return NextResponse.json({ processed, failed: (data?.length ?? 0) - processed }, { headers: checkoutHeaders });
  } catch {
    return new NextResponse(null, { status: 503, headers: checkoutHeaders });
  }
}
