import { createClient } from "@/lib/supabase/client";
import { UserRole } from "@/types/domain.types";

export interface RegisterCompanyDTO {
  companyName: string;
  slug: string;
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  rfc?: string;
}

export interface LoginDTO {
  email: string;
  password: string;
}

export interface AuthSessionData {
  userId: string;
  tenantId: string;
  fullName: string;
  email: string;
  role: UserRole;
  locationId?: string | null;
  companyName: string;
  tenantSlug: string;
  logoUrl?: string | null;
}

/**
 * Servicio de autenticacion y registro de empresas (Tenants)
 */
export const authService = {
  /**
   * Registra una nueva empresa y crea su usuario administrador
   */
  async registerCompany(data: RegisterCompanyDTO): Promise<{ userId: string; tenantId: string }> {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.userId || !payload?.tenantId) {
      throw new Error(payload?.error || "Error al registrar la empresa.");
    }

    return {
      userId: payload.userId,
      tenantId: payload.tenantId,
    };
  },

  /**
   * Inicia sesion con correo y contrasena
   */
  async login(data: LoginDTO): Promise<AuthSessionData> {
    const supabase = createClient();

    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: data.email,
      password: data.password,
    });

    if (authError) {
      throw new Error("Credenciales invalidas. Verifique su correo y contrasena.");
    }

    if (!authData.user) {
      throw new Error("Error al obtener la sesion del usuario.");
    }

    // Obtener perfil y datos del tenant
    const session = await this.getCurrentSession();
    if (!session) {
      throw new Error("El usuario no tiene una empresa asociada valida.");
    }

    return session;
  },

  /**
   * Cierra la sesion activa
   */
  async logout(): Promise<void> {
    const supabase = createClient();
    await supabase.auth.signOut();
  },

  /**
   * Obtiene los datos de la sesion actual del usuario autenticado
   */
  async getCurrentSession(): Promise<AuthSessionData | null> {
    const supabase = createClient();

    try {
      // Timeout de protección de 3.5s para llamadas de auth en el navegador
      const userPromise = supabase.auth.getUser();
      const timeoutPromise = new Promise<{ data: { user: null } }>((resolve) =>
        setTimeout(() => resolve({ data: { user: null } }), 3500)
      );

      const { data: { user } } = await Promise.race([userPromise, timeoutPromise]);
      if (!user) return null;

      const { data: profile, error: profileError } = await supabase
        .from("user_profiles")
        .select("tenant_id, full_name, role, location_id, is_active, tenants(name, slug, logo_url, rfc, phone, email, address, whatsapp)")
        .eq("id", user.id)
        .single();

      if (profileError || !profile || !profile.is_active) {
        return null;
      }

      const tenantObj = profile.tenants as unknown as {
        name: string;
        slug: string;
        logo_url?: string | null;
      } | null;

      return {
        userId: user.id,
        tenantId: profile.tenant_id,
        fullName: profile.full_name,
        email: user.email || "",
        role: profile.role as UserRole,
        locationId: profile.location_id || null,
        companyName: tenantObj?.name || "Empresa",
        tenantSlug: tenantObj?.slug || "",
        logoUrl: tenantObj?.logo_url || null,
      };
    } catch (err) {
      console.warn("[AuthService] Error o timeout en getCurrentSession:", err);
      return null;
    }
  },
};

