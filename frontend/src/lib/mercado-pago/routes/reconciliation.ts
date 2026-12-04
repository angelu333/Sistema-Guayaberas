import type { CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { checkoutConfig, checkoutHeaders, getOrder, reconcile, checkoutInstallation, checkoutWithConnection, createProviderOrder, type CheckoutConfig } from "@/lib/mercado-pago/checkout";

async function reconcilePayments(target: CheckoutTarget, config: CheckoutConfig) {
  await checkoutInstallation(config);
  const connected = await checkoutWithConnection(config);
  const { data, error } = await config.db.from("checkout_orders").select("id")
    .eq("tenant_id", config.tenantId).not("provider_id", "is", null)
    .in("status", ["pending", "paid", "partially_refunded"])
    .order("checked_at").limit(10);
  if (error) throw error;
  const uncertain = target !== "test" ? await config.db.from("checkout_orders").select("id")
    .eq("tenant_id", config.tenantId).eq("status", "pending").is("provider_id", null)
    .lt("created_at", new Date(Date.now() - 2 * 60 * 1000).toISOString())
    .gt("created_at", new Date(Date.now() - 30 * 60 * 1000).toISOString())
    .order("checked_at").limit(2) : { data: [], error: null };
  if (uncertain.error) throw uncertain.error;
  let processed = 0;
  let attempted = 0;
  const deadline = Date.now() + 18_000;
  const rows = [...(uncertain.data ?? []), ...(data ?? [])];
  for (const row of rows) {
    if (target !== "test" && Date.now() >= deadline) break;
    attempted++;
    try {
      const order = await getOrder(connected, row.id);
      if (order.provider_id) await reconcile(connected, order);
      else if (target !== "test" && order.status === "pending") await createProviderOrder(connected, order);
      processed++;
    } catch {
      // Rotate failures behind older unchecked orders on the next run.
      if (target !== "test") {
        await config.db.from("checkout_orders").update({ checked_at: new Date().toISOString() })
          .eq("tenant_id", config.tenantId).eq("id", row.id);
      }
    }
  }
  return { processed, failed: attempted - processed };
}

export async function GET(target: CheckoutTarget, req: NextRequest, processEmails?: (config: CheckoutConfig) => Promise<object | null>) {
  const config = checkoutConfig(target);
  const expected = config?.cronSecret ? "Bearer " + config.cronSecret : "";
  const received = req.headers.get("authorization") ?? "";
  if (!config || req.nextUrl.origin !== config.origin || !expected || Buffer.byteLength(received) !== Buffer.byteLength(expected) ||
    !timingSafeEqual(Buffer.from(received), Buffer.from(expected))) {
    return new NextResponse(null, { status: 401, headers: checkoutHeaders });
  }
  const payments = await reconcilePayments(target, config).catch(() => null);
  const emails = await processEmails?.(config).catch(() => {
    console.warn("No se pudo procesar la cola de correos de Avaris.");
    return { available: false };
  });
  if (!payments) return new NextResponse(null, { status: 503, headers: checkoutHeaders });
  return NextResponse.json({ ...payments, ...(emails ? { emails } : {}) }, { headers: checkoutHeaders });
}
