import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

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
  email: z.string().trim().email(),
  password: z.string().min(6).max(128),
  phone: z.string().trim().max(30).optional().nullable(),
  rfc: z.string().trim().max(20).optional().nullable(),
});

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  const parsed = registerSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Datos de registro inválidos." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const data = parsed.data;
  let createdTenantId: string | null = null;
  let createdUserId: string | null = null;

  try {
    const { data: tenant, error: tenantError } = await supabaseAdmin
      .from("tenants")
      .insert({
        name: data.companyName,
        slug: data.slug,
        phone: data.phone || null,
        rfc: data.rfc || null,
        email: data.email.toLowerCase(),
        is_active: true,
      })
      .select("id")
      .single();

    if (tenantError || !tenant) {
      if (tenantError?.code === "23505") {
        return NextResponse.json(
          { error: "El identificador URL (slug) de la empresa ya esta en uso." },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
      throw new Error(tenantError?.message || "No se pudo registrar la empresa.");
    }
    createdTenantId = tenant.id;

    const { error: settingsError } = await supabaseAdmin.from("tenant_settings").insert({
      tenant_id: createdTenantId,
      currency: "MXN",
      timezone: "America/Merida",
      low_stock_threshold: 5,
      allow_negative_stock: false,
    });
    if (settingsError) throw new Error(settingsError.message);

    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 30);

    const { error: planError } = await supabaseAdmin.from("tenant_plans").insert({
      tenant_id: createdTenantId,
      plan_type: "trial",
      status: "active",
      trial_ends_at: trialEndsAt.toISOString(),
    });
    if (planError) throw new Error(planError.message);

    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: data.email.toLowerCase(),
      password: data.password,
      email_confirm: true,
      user_metadata: {
        full_name: data.fullName,
        tenant_id: createdTenantId,
        role: "admin",
      },
    });
    if (authError || !authData.user) {
      throw new Error(authError?.message || "No se pudo crear la cuenta de usuario.");
    }
    createdUserId = authData.user.id;

    const { error: profileError } = await supabaseAdmin.from("user_profiles").insert({
      id: createdUserId,
      tenant_id: createdTenantId,
      full_name: data.fullName,
      role: "admin",
      is_active: true,
    });
    if (profileError) throw new Error(profileError.message);

    return NextResponse.json(
      { userId: createdUserId, tenantId: createdTenantId },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    if (createdUserId) {
      await supabaseAdmin.auth.admin.deleteUser(createdUserId).catch(() => {});
    }
    if (createdTenantId) {
      await supabaseAdmin.from("tenants").delete().eq("id", createdTenantId);
    }
    return NextResponse.json(
      { error: err?.message || "Error al registrar la empresa." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
