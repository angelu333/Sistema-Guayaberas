import { createClient } from "@/lib/supabase/client";

const supabase = createClient();

export interface TransferItem {
  variantId: string;
  sku: string;
  productName: string;
  colorName: string | null;
  sizeName: string | null;
  quantity: number;
  availableStock: number;
}

export interface CreateTransferDTO {
  tenantId: string;
  userId: string;
  origenLocationId: string;
  destinoLocationId: string;
  items: { variantId: string; quantity: number }[];
  notes?: string;
}

export interface TransferRecord {
  id: string;
  tenantId: string;
  folio: string;
  origenLocationId: string;
  origenLocationName: string;
  destinoLocationId: string;
  destinoLocationName: string;
  status: "pendiente" | "en_transito" | "completada" | "cancelada";
  notes: string | null;
  createdAt: string;
  completedAt: string | null;
  items: TransferItemRecord[];
}

export interface TransferItemRecord {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  colorName: string | null;
  sizeName: string | null;
  quantity: number;
}

export const transfersService = {
  /**
   * Crea una nueva transferencia entre sucursales en estado "pendiente".
   */
  async createTransfer(dto: CreateTransferDTO): Promise<{ success: boolean; transferId?: string; folio?: string; error?: string }> {
    const { data, error } = await supabase.rpc("create_atomic_transfer", {
      p_user_id: dto.userId,
      p_origen_location_id: dto.origenLocationId,
      p_destino_location_id: dto.destinoLocationId,
      p_items: dto.items.map((item) => ({
        variantId: item.variantId,
        quantity: item.quantity,
      })),
      p_notes: dto.notes?.trim() || "",
    });

    if (error || !data?.transferId || !data?.folio) {
      return {
        success: false,
        error: error?.message || "No se pudo completar la transferencia.",
      };
    }

    return {
      success: true,
      transferId: data.transferId,
      folio: data.folio,
    };
  },

  /**
   * Obtiene el historial de transferencias del tenant.
   */
  async getTransfers(tenantId: string, limit = 50): Promise<TransferRecord[]> {
    const { data, error } = await supabase
      .from("transferencias")
      .select(`
        id,
        tenant_id,
        folio,
        origen_location_id,
        destino_location_id,
        status,
        notes,
        created_at,
        completed_at,
        origen:ubicaciones!transferencias_origen_location_id_fkey(name),
        destino:ubicaciones!transferencias_destino_location_id_fkey(name),
        detalle_transferencias(
          id,
          variant_id,
          quantity,
          variantes_producto(
            sku,
            productos(name),
            colores(name),
            tallas(name)
          )
        )
      `)
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("Error al obtener transferencias:", error);
      return [];
    }

    return (data || []).map((row: any) => ({
      id: row.id,
      tenantId: row.tenant_id,
      folio: row.folio,
      origenLocationId: row.origen_location_id,
      origenLocationName: row.origen?.name || "Origen",
      destinoLocationId: row.destino_location_id,
      destinoLocationName: row.destino?.name || "Destino",
      status: row.status,
      notes: row.notes,
      createdAt: row.created_at,
      completedAt: row.completed_at,
      items: (row.detalle_transferencias || []).map((d: any) => {
        const v = d.variantes_producto;
        return {
          id: d.id,
          variantId: d.variant_id,
          sku: v?.sku || "S/SKU",
          productName: v?.productos?.name || "Producto",
          colorName: v?.colores?.name || null,
          sizeName: v?.tallas?.name || null,
          quantity: d.quantity,
        };
      }),
    }));
  },

  /**
   * Obtiene las variantes con sus existencias disponibles en una ubicación específica.
   */
  async getVariantsWithStockAt(tenantId: string, locationId: string): Promise<TransferItem[]> {
    const { data, error } = await supabase
      .from("existencias")
      .select(`
        quantity,
        variant_id,
        variantes_producto!inner(
          sku,
          is_active,
          productos!inner(name),
          colores(name),
          tallas(name)
        )
      `)
      .eq("tenant_id", tenantId)
      .eq("location_id", locationId)
      .gt("quantity", 0);

    if (error) {
      console.error("Error al obtener stock por ubicación:", error);
      return [];
    }

    return (data || [])
      .filter((row: any) => row.variantes_producto?.is_active)
      .map((row: any) => {
        const v = row.variantes_producto;
        return {
          variantId: row.variant_id,
          sku: v?.sku || "S/SKU",
          productName: v?.productos?.name || "Producto",
          colorName: v?.colores?.name || null,
          sizeName: v?.tallas?.name || null,
          quantity: 0,
          availableStock: row.quantity,
        };
      });
  },
};
