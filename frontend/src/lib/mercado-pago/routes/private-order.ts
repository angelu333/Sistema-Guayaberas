import type { CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  checkoutConfig, checkoutHeaders, CheckoutError, getOrder, limit, publicOrder, reconcile, checkoutInstallation, checkoutWithConnection,
} from "@/lib/mercado-pago/checkout";
import { validToken } from "@/lib/mercado-pago/checkout-validation";

export async function POST(target: CheckoutTarget, req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const config = checkoutConfig(target);
  const { id } = await context.params;
  const token = req.headers.get("X-Order-Token") ?? "";
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin ||
    !z.uuid().safeParse(id).success || !validToken(id, token, config.secret)) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    await checkoutInstallation(config);
    await limit(config, "status:" + id, 8);
    let order = await getOrder(config, id);
    let verifying = false;
    try { order = await reconcile(await checkoutWithConnection(config), order); } catch { verifying = true; }
    return NextResponse.json({ ...await publicOrder(config, order), verifying }, { headers: checkoutHeaders });
  } catch (error) {
    const known = error instanceof CheckoutError;
    return NextResponse.json({ error: known ? error.message : "No se pudo consultar el pedido." },
      { status: known ? error.status : 503, headers: checkoutHeaders });
  }
}
