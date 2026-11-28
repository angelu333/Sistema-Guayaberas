import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  exchangeSandboxCode, getSandboxAdmin, getSandboxConfig, sandboxCredentialContext, sandboxStateCookie, sandboxStateHash,
} from "@/lib/mercado-pago/sandbox";
import { encryptSandboxCredentials } from "@/lib/mercado-pago/sandbox-crypto";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const secretPattern = /^[A-Za-z0-9_-]{43}$/;

export async function GET(req: NextRequest) {
  const config = getSandboxConfig();
  if (!config || req.nextUrl.origin !== config.origin) {
    return new NextResponse(null, { status: 404, headers });
  }

  const { origin } = config;
  function finish(result: string, clearCookie = true) {
    const url = new URL("/configuracion", origin);
    url.searchParams.set("mp_sandbox", result);
    url.hash = "mercado-pago";
    const response = NextResponse.redirect(url, { status: 303, headers });
    if (clearCookie) {
      response.cookies.set(sandboxStateCookie, "", {
        httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0,
      });
    }
    return response;
  }

  const params = req.nextUrl.searchParams;
  const state = params.get("state") ?? "";
  const cookie = req.cookies.get(sandboxStateCookie)?.value ?? "";
  if (params.getAll("state").length !== 1 || !secretPattern.test(state) ||
      !secretPattern.test(cookie) || !timingSafeEqual(Buffer.from(state), Buffer.from(cookie))) {
    return finish("expired", false);
  }

  try {
    const admin = await getSandboxAdmin(config);
    if (!admin) return finish("expired");

    const stateHash = sandboxStateHash(config, state);
    const { data: attempt, error } = await admin.db.from("mercado_pago_sandbox_oauth")
      .update({ claimed: true })
      .eq("tenant_id", admin.tenantId)
      .eq("user_id", admin.userId)
      .eq("state_hash", stateHash)
      .eq("claimed", false)
      .gt("expires_at", new Date().toISOString())
      .select("verifier")
      .maybeSingle();
    if (error) throw error;
    if (!attempt) return finish("expired", false);

    const code = params.get("code");
    if (params.has("error") || params.getAll("code").length !== 1 || !code || code.length > 2048) {
      return finish("cancelled");
    }

    const tokens = await exchangeSandboxCode(config, code, attempt.verifier);
    const credentials = encryptSandboxCredentials(
      config.encryptionKey,
      sandboxCredentialContext(config.clientId, admin.tenantId, tokens.user_id),
      { accessToken: tokens.access_token, refreshToken: tokens.refresh_token },
    );
    const { data: result, error: saveError } = await admin.db.rpc("complete_mercado_pago_sandbox_oauth", {
      p_tenant_id: admin.tenantId,
      p_user_id: admin.userId,
      p_state_hash: stateHash,
      p_application_id: config.clientId,
      p_seller_id: tokens.user_id,
      p_credentials: credentials,
      p_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    });
    if (saveError) throw saveError;
    return finish(result === "connected" || result === "different_account" ? result : "expired");
  } catch {
    return finish("failed");
  }
}
