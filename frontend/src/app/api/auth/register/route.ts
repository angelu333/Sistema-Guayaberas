import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const registerSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, "El identificador URL solo puede contener minúsculas, números y guiones."),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(6).max(128),
  phone: z.string().trim().max(30).optional().nullable(),
  rfc: z.string().trim().max(20).optional().nullable(),
});

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };
const REGISTER_MAX_PER_HOUR = 5;
const ONE_HOUR_MS = 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const limit = checkRateLimit(`register:${clientIp}`, REGISTER_MAX_PER_HOUR, ONE_HOUR_MS);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Demasiados intentos de registro. Intenta nuevamente más tarde." },
      {
        status: 429,
        headers: { ...NO_STORE_HEADERS, "Retry-After": String(limit.retryAfterSec) },
      }
    );
  }

  const parsed = registerSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Datos de registro inválidos." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const data = parsed.data;
  const normalizedEmail = data.email.toLowerCase();
  let createdTenantId: string | null = null;
  let createdUserId: string | null = null;

  try {
    // 1. Verificar previamente si el slug ya existe para evitar crear usuarios huérfanos en Auth
    const { data: existingSlug } = await supabaseAdmin
      .from("tenants")
      .select("id")
      .eq("slug", data.slug)
      .maybeSingle();

    if (existingSlug) {
      return NextResponse.json(
        { error: "El identificador URL (slug) de la empresa ya esta en uso." },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    // 2. Crear cuenta en Auth primero
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: normalizedEmail,
      password: data.password,
      email_confirm: true,
      user_metadata: {
        full_name: data.fullName,
        role: "admin",
      },
    });

    if (authError || !authData.user) {
      const msg = (authError?.message || "").toLowerCase();
      if (msg.includes("already") || msg.includes("registered") || msg.includes("exists")) {
        return NextResponse.json(
          { error: "Este correo electrónico ya está registrado." },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
      console.error("[API/AUTH/REGISTER] Error creando usuario en Auth:", authError);
      return NextResponse.json(
        { error: "No se pudo crear la cuenta de usuario." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    createdUserId = authData.user.id;

    // 3. Crear empresa + configuración + plan + perfil en una sola transacción SQL (migración 037)
    const { data: rpcTenantId, error: rpcError } = await supabaseAdmin.rpc("register_tenant_atomic", {
      p_user_id: createdUserId,
      p_company_name: data.companyName,
      p_slug: data.slug,
      p_full_name: data.fullName,
      p_email: normalizedEmail,
      p_phone: data.phone || null,
      p_rfc: data.rfc || null,
    });

    if (!rpcError && rpcTenantId) {
      createdTenantId = String(rpcTenantId);
      await supabaseAdmin.auth.admin
        .updateUserById(createdUserId, {
          user_metadata: {
            full_name: data.fullName,
            tenant_id: createdTenantId,
            role: "admin",
          },
        })
        .catch(() => {});

      return NextResponse.json(
        { userId: createdUserId, tenantId: createdTenantId },
        { status: 201, headers: NO_STORE_HEADERS }
      );
    }

    // Si falló por slug duplicado en carrera concurrente
    if (rpcError?.code === "23505") {
      await supabaseAdmin.auth.admin.deleteUser(createdUserId).catch(() => {});
      return NextResponse.json(
        { error: "El identificador URL (slug) de la empresa ya esta en uso." },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    // Fallback compatible únicamente cuando la BD aún no tiene aplicada la migración 037
    if (rpcError && rpcError.code !== "PGRST202" && rpcError.code !== "42883") {
      throw rpcError;
    }

    const { data: tenant, error: tenantError } = await supabaseAdmin
      .from("tenants")
      .insert({
        name: data.companyName,
        slug: data.slug,
        phone: data.phone || null,
        rfc: data.rfc || null,
        email: normalizedEmail,
        is_active: true,
      })
      .select("id")
      .single();

    if (tenantError || !tenant) {
      if (tenantError?.code === "23505") {
        await supabaseAdmin.auth.admin.deleteUser(createdUserId).catch(() => {});
        return NextResponse.json(
          { error: "El identificador URL (slug) de la empresa ya esta en uso." },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
      throw tenantError || new Error("tenant_insert_failed");
    }
    createdTenantId = tenant.id;

    const { error: settingsError } = await supabaseAdmin.from("tenant_settings").insert({
      tenant_id: createdTenantId,
      currency: "MXN",
      timezone: "America/Merida",
      low_stock_threshold: 5,
      allow_negative_stock: false,
    });
    if (settingsError) throw settingsError;

    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 30);

    const { error: planError } = await supabaseAdmin.from("tenant_plans").insert({
      tenant_id: createdTenantId,
      plan_type: "trial",
      status: "active",
      trial_ends_at: trialEndsAt.toISOString(),
    });
    if (planError) throw planError;

    const { error: profileError } = await supabaseAdmin.from("user_profiles").insert({
      id: createdUserId,
      tenant_id: createdTenantId,
      full_name: data.fullName,
      role: "admin",
      is_active: true,
    });
    if (profileError) throw profileError;

    await supabaseAdmin.auth.admin
      .updateUserById(createdUserId, {
        user_metadata: {
          full_name: data.fullName,
          tenant_id: createdTenantId,
          role: "admin",
        },
      })
      .catch(() => {});

    return NextResponse.json(
      { userId: createdUserId, tenantId: createdTenantId },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err: unknown) {
    console.error("[API/AUTH/REGISTER] Error al registrar empresa:", err);
    if (createdUserId) {
      await supabaseAdmin.auth.admin.deleteUser(createdUserId).catch(() => {});
    }
    if (createdTenantId) {
      try {
        await supabaseAdmin.from("tenants").delete().eq("id", createdTenantId);
      } catch (cleanupErr) {
        console.error("[API/AUTH/REGISTER] Error limpiando tenant tras fallo:", cleanupErr);
      }
    }
    return NextResponse.json(
      { error: "No se pudo completar el registro de la empresa. Intenta nuevamente." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
