import { createClient } from "@/lib/supabase/client";
import type { Tenant, TenantSettings } from "@/types/domain.types";
import { sanitizeGaMeasurementId, sanitizeMetaPixelId } from "@/lib/analytics/validation";

const supabase = createClient();

export interface UpdateTenantDTO {
  name: string;
  slug?: string;
  rfc?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  logoUrl?: string | null;
  whatsapp?: string | null;
  ticketHeader?: string | null;
  ticketFooter?: string | null;
  bannerText?: string | null;
  gaMeasurementId?: string | null;
  metaPixelId?: string | null;
}

export const settingsService = {
  /**
   * Obtiene la información completa de la empresa y su configuración
   */
  async getTenantInfo(tenantId: string): Promise<{ tenant: Tenant; settings: TenantSettings | null }> {
    const { data: tenantData, error: tenantErr } = await supabase
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .single();

    if (tenantErr) {
      throw new Error(`Error al obtener información de la empresa: ${tenantErr.message}`);
    }

    const { data: settingsData } = await supabase
      .from("tenant_settings")
      .select("*")
      .eq("tenant_id", tenantId)
      .single();

    const tenant: Tenant = {
      id: tenantData.id,
      name: tenantData.name,
      slug: tenantData.slug,
      rfc: tenantData.rfc,
      phone: tenantData.phone,
      email: tenantData.email,
      address: tenantData.address,
      logoUrl: tenantData.logo_url,
      whatsapp: tenantData.whatsapp,
      isActive: tenantData.is_active,
      createdAt: tenantData.created_at,
    };

    const settings: TenantSettings | null = settingsData
      ? {
          id: settingsData.id,
          tenantId: settingsData.tenant_id,
          currency: settingsData.currency,
          timezone: settingsData.timezone,
          lowStockThreshold: settingsData.low_stock_threshold,
          allowNegativeStock: settingsData.allow_negative_stock,
          ticketHeader: settingsData.ticket_header,
          ticketFooter: settingsData.ticket_footer,
          gaMeasurementId: settingsData.ga_measurement_id ?? null,
          metaPixelId: settingsData.meta_pixel_id ?? null,
        }
      : null;

    return { tenant, settings };
  },

  /**
   * Actualiza los datos comerciales, logotipo y contacto de la empresa
   */
  async updateTenantProfile(tenantId: string, dto: UpdateTenantDTO): Promise<void> {
    const { error: tenantErr } = await supabase
      .from("tenants")
      .update({
        name: dto.name.trim(),
        slug: dto.slug ? dto.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, "-") : undefined,
        rfc: dto.rfc?.trim() || null,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim() || null,
        address: dto.address?.trim() || null,
        logo_url: dto.logoUrl || null,
        whatsapp: dto.whatsapp?.trim() || null,
      })
      .eq("id", tenantId);

    if (tenantErr) {
      throw new Error(`Error al actualizar datos de la empresa: ${tenantErr.message}`);
    }

    // Actualizar o crear configuración de tickets / eslogan / analítica
    const bannerVal = dto.bannerText !== undefined ? dto.bannerText : dto.ticketHeader;
    if (
      dto.ticketFooter !== undefined ||
      bannerVal !== undefined ||
      dto.gaMeasurementId !== undefined ||
      dto.metaPixelId !== undefined
    ) {
      const { data: existing } = await supabase
        .from("tenant_settings")
        .select("id")
        .eq("tenant_id", tenantId)
        .single();

      const updateData: Record<string, string | null> = {};
      if (dto.ticketFooter !== undefined) updateData.ticket_footer = dto.ticketFooter?.trim() || null;
      if (bannerVal !== undefined) updateData.ticket_header = bannerVal?.trim() || null;

      if (dto.gaMeasurementId !== undefined) {
        const rawGa = dto.gaMeasurementId?.trim() || "";
        if (rawGa) {
          const cleanGa = sanitizeGaMeasurementId(rawGa);
          if (!cleanGa) {
            throw new Error("El ID de Google Analytics 4 debe tener el formato G-XXXXXXXXXX.");
          }
          updateData.ga_measurement_id = cleanGa;
        } else {
          updateData.ga_measurement_id = null;
        }
      }

      if (dto.metaPixelId !== undefined) {
        const rawPixel = dto.metaPixelId?.trim() || "";
        if (rawPixel) {
          const cleanPixel = sanitizeMetaPixelId(rawPixel);
          if (!cleanPixel) {
            throw new Error("El ID de Meta Pixel debe contener únicamente entre 10 y 20 dígitos.");
          }
          updateData.meta_pixel_id = cleanPixel;
        } else {
          updateData.meta_pixel_id = null;
        }
      }

      if (existing) {
        const { error: settingsErr } = await supabase
          .from("tenant_settings")
          .update(updateData)
          .eq("tenant_id", tenantId);

        if (settingsErr) {
          throw new Error(`Error al actualizar configuración de la tienda: ${settingsErr.message}`);
        }
      } else {
        const { error: insertErr } = await supabase.from("tenant_settings").insert({
          tenant_id: tenantId,
          ...updateData,
        });

        if (insertErr) {
          throw new Error(`Error al guardar configuración de la tienda: ${insertErr.message}`);
        }
      }
    }
  },

  /**
   * Actualiza el nombre del perfil del usuario
   */
  async updateUserProfile(userId: string, fullName: string): Promise<void> {
    const { error } = await supabase
      .from("user_profiles")
      .update({ full_name: fullName.trim() })
      .eq("id", userId);

    if (error) {
      throw new Error(`Error al actualizar perfil de usuario: ${error.message}`);
    }
  },

  /**
   * Cambia la contraseña del usuario conectado
   */
  async changePassword(newPassword: string): Promise<void> {
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (error) {
      throw new Error(`Error al cambiar contraseña: ${error.message}`);
    }
  },
};
