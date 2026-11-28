import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSandboxAdmin, getSandboxConfig, sandboxCredentialContext } from "@/lib/mercado-pago/sandbox";
import { decryptSandboxCredentials } from "@/lib/mercado-pago/sandbox-crypto";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
const orderId = z.string().regex(/^ORDTST[A-Z0-9]+$/);
const orderResponse = z.object({
  id: orderId,
  external_reference: z.uuid(),
  user_id: z.union([z.string(), z.int()]).transform(String),
  total_amount: z.literal("100.00"),
  currency: z.literal("MXN"),
  country_code: z.literal("MEX"),
  checkout_url: z.url(),
});

export async function POST(req: NextRequest) {
  const config = getSandboxConfig();
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin) {
    return NextResponse.json({}, { status: 404, headers });
  }

  try {
    const admin = await getSandboxAdmin(config);
    if (!admin) return NextResponse.json({}, { status: 404, headers });
    const attempt = z.uuid().safeParse(req.headers.get("Idempotency-Key"));
    if (!attempt.success) return NextResponse.json({}, { status: 400, headers });

    const { data: connection, error } = await admin.db.from("mercado_pago_sandbox_connections")
      .select("seller_id, credentials")
      .eq("tenant_id", admin.tenantId)
      .eq("application_id", config.clientId)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) throw error;
    if (!connection) {
      return NextResponse.json({ error: "Conecta una cuenta de prueba vigente." }, { status: 409, headers });
    }

    const credentials = decryptSandboxCredentials(
      config.encryptionKey,
      sandboxCredentialContext(config.clientId, admin.tenantId, connection.seller_id),
      connection.credentials,
    );
    const { accessToken } = z.object({ accessToken: z.string().regex(/^TEST-.+$/) }).parse(credentials);
    const response = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Idempotency-Key": attempt.data,
      },
      body: JSON.stringify({
        type: "online",
        processing_mode: "manual",
        total_amount: "100.00",
        external_reference: attempt.data,
        items: [{ title: "Guayabera de prueba", unit_price: "100.00", quantity: 1 }],
      }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      return NextResponse.json({
        error: `Mercado Pago rechazó la orden de prueba (HTTP ${response.status}).`,
      }, { status: 502, headers });
    }

    const order = orderResponse.parse(await response.json());
    const url = new URL(order.checkout_url);
    if (order.user_id !== connection.seller_id || order.external_reference !== attempt.data ||
        url.origin !== "https://www.mercadopago.com.mx" || url.username || url.password ||
        url.pathname !== "/checkout/v1/redirect" || url.searchParams.get("order_id") !== order.id) {
      throw new Error("Unexpected sandbox order");
    }

    return NextResponse.json({ id: order.id, checkoutUrl: url.href }, { headers });
  } catch {
    return NextResponse.json({ error: "No se pudo verificar la orden de prueba." }, { status: 502, headers });
  }
}
