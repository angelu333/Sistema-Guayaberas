import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { hashOAuthSecret } from "./sandbox-crypto";

export const sandboxPath = "/api/admin/mercado-pago";
export const sandboxStateCookie = "__Host-mp-sandbox-state";
export const sandboxOAuthLifetime = 10 * 60;

const variables = z.object({
  MERCADO_PAGO_SANDBOX_ORIGIN: z.url(),
  MERCADO_PAGO_SANDBOX_CLIENT_ID: z.string().regex(/^\d+$/),
  MERCADO_PAGO_SANDBOX_CLIENT_SECRET: z.string().min(1),
  MERCADO_PAGO_SANDBOX_ENCRYPTION_KEY: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  MERCADO_PAGO_SANDBOX_ADMINS: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
});

const pilotAdmins = z.record(z.uuid(), z.uuid());

export function getSandboxConfig() {
  const parsed = variables.safeParse(process.env);
  if (!parsed.success) return null;

  const env = parsed.data;
  const origin = new URL(env.MERCADO_PAGO_SANDBOX_ORIGIN);
  if (origin.protocol !== "https:" || origin.href !== origin.origin + "/") return null;

  let adminMapping: unknown;
  try {
    adminMapping = JSON.parse(env.MERCADO_PAGO_SANDBOX_ADMINS);
  } catch {
    return null;
  }
  const admins = pilotAdmins.safeParse(adminMapping);
  if (!admins.success || Object.keys(admins.data).length === 0) return null;

  return {
    origin: origin.origin,
    redirectUri: new URL(sandboxPath + "/callback", origin).href,
    clientId: env.MERCADO_PAGO_SANDBOX_CLIENT_ID,
    clientSecret: env.MERCADO_PAGO_SANDBOX_CLIENT_SECRET,
    encryptionKey: Buffer.from(env.MERCADO_PAGO_SANDBOX_ENCRYPTION_KEY, "base64"),
    admins: admins.data,
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

type SandboxConfig = NonNullable<ReturnType<typeof getSandboxConfig>>;

export function sandboxCredentialContext(clientId: string, tenantId: string, sellerId: string) {
  return `mercado-pago:sandbox:${clientId}:${tenantId}:${sellerId}`;
}

export function sandboxStateHash(config: SandboxConfig, state: string) {
  return hashOAuthSecret(`${config.redirectUri}:${config.clientId}:${state}`);
}

export async function getSandboxAdmin(config: SandboxConfig) {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return null;

  // Legacy profile policies alone are insufficient for payments. This mapping
  // is set on the sandbox server by the person who provisions the test users.
  const tenantId = config.admins[user.id];
  if (!tenantId) return null;

  const db = createSupabaseClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile, error: profileError } = await db.from("user_profiles")
    .select("id")
    .eq("id", user.id)
    .eq("tenant_id", tenantId)
    .eq("role", "admin")
    .eq("is_active", true)
    .maybeSingle();
  if (profileError) throw new Error("Could not verify sandbox administrator");
  if (!profile) return null;

  return { db, tenantId, userId: user.id };
}

export function createAuthorizationUrl(config: SandboxConfig, state: string, verifier: string) {
  const url = new URL("https://auth.mercadopago.com.mx/authorization");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    platform_id: "mp",
    redirect_uri: config.redirectUri,
    state,
    code_challenge: hashOAuthSecret(verifier),
    code_challenge_method: "S256",
  }).toString();
  return url.href;
}

const tokenResponse = z.object({
  live_mode: z.literal(false),
  token_type: z.string().regex(/^bearer$/i),
  scope: z.string().refine((scope) => {
    const permissions = scope.split(/\s+/);
    return ["read", "write", "offline_access"].every((value) => permissions.includes(value));
  }),
  user_id: z.union([z.int().positive(), z.string().regex(/^[1-9]\d*$/)]).transform(String),
  access_token: z.string().regex(/^TEST-.+$/).max(4096),
  refresh_token: z.string().min(1).max(4096),
  expires_in: z.int().min(1).max(31_536_000),
});

export async function exchangeSandboxCode(config: SandboxConfig, code: string, verifier: string) {
  const response = await fetch("https://api.mercadopago.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: config.redirectUri,
      test_token: true,
    }),
  });
  if (!response.ok) throw new Error("Sandbox authorization rejected");
  const tokens = tokenResponse.safeParse(await response.json());
  if (!tokens.success) throw new Error("Unexpected sandbox authorization response");
  return tokens.data;
}
