import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  checkoutConfig, checkoutHeaders, CheckoutError, getOrder, limit, publicOrder, reconcile, testInstallation, checkoutWithTestConnection,
} from "@/lib/mercado-pago/checkout";
import { validToken } from "@/lib/mercado-pago/checkout-validation";

export const runtime = "nodejs";

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const config = checkoutConfig();
  const { id } = await context.params;
  const token = req.headers.get("X-Order-Token") ?? "";
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin ||
    !z.uuid().safeParse(id).success || !validToken(id, token, config.BETEL_TEST_SECRET)) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    await testInstallation(config);
    await limit(config, "status:" + id, 8);
    let order = await getOrder(config, id);
    let verifying = false;
    try { order = await reconcile(await checkoutWithTestConnection(config), order); } catch { verifying = true; }
    return NextResponse.json({ ...await publicOrder(config, order), verifying }, { headers: checkoutHeaders });
  } catch (error) {
    const known = error instanceof CheckoutError;
    return NextResponse.json({ error: known ? error.message : "No se pudo consultar el pedido." },
      { status: known ? error.status : 503, headers: checkoutHeaders });
  }
}
