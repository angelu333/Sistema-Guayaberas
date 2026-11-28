import { NextRequest, NextResponse } from "next/server";
import {
  createAuthorizationUrl, getSandboxAdmin, getSandboxConfig, sandboxOAuthLifetime, sandboxStateCookie, sandboxStateHash,
} from "@/lib/mercado-pago/sandbox";
import { createOAuthSecret } from "@/lib/mercado-pago/sandbox-crypto";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  const config = getSandboxConfig();
  if (!config || req.nextUrl.origin !== config.origin) {
    return NextResponse.json({}, { status: 404, headers });
  }

  try {
    const admin = await getSandboxAdmin(config);
    if (!admin) return NextResponse.json({}, { status: 404, headers });

    const { data, error } = await admin.db.from("mercado_pago_sandbox_connections")
      .select("seller_id, expires_at")
      .eq("tenant_id", admin.tenantId)
      .eq("application_id", config.clientId)
      .maybeSingle();
    if (error) throw error;

    return NextResponse.json({
      connection: data ? {
        sellerId: data.seller_id,
        expired: Date.parse(data.expires_at) <= Date.now(),
      } : null,
    }, { headers });
  } catch {
    return NextResponse.json({ error: "No se pudo consultar la conexión de prueba." }, { status: 503, headers });
  }
}

export async function POST(req: NextRequest) {
  const config = getSandboxConfig();
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin) {
    return NextResponse.json({}, { status: 404, headers });
  }

  try {
    const admin = await getSandboxAdmin(config);
    if (!admin) return NextResponse.json({}, { status: 404, headers });

    const state = createOAuthSecret();
    const verifier = createOAuthSecret();
    const { error } = await admin.db.from("mercado_pago_sandbox_oauth").upsert({
      tenant_id: admin.tenantId,
      user_id: admin.userId,
      state_hash: sandboxStateHash(config, state),
      verifier,
      expires_at: new Date(Date.now() + sandboxOAuthLifetime * 1000).toISOString(),
      claimed: false,
    });
    if (error) throw error;

    const response = NextResponse.json({ authorizationUrl: createAuthorizationUrl(config, state, verifier) }, { headers });
    response.cookies.set(sandboxStateCookie, state, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: sandboxOAuthLifetime,
    });
    return response;
  } catch {
    return NextResponse.json({ error: "No se pudo iniciar la autorización de prueba." }, { status: 503, headers });
  }
}
