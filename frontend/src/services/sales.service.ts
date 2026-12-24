import { createClient } from "@/lib/supabase/client";
import type { CartItem, PaymentMethod } from "@/types/domain.types";
import { checkoutTargetForTenant } from "@/lib/mercado-pago/storefront";
import { calculateSaleTotals, getSaleAdjustmentPercent, roundSaleAmount, saleLineSubtotal } from "@/lib/pos/sale-totals";

const supabase = createClient();

export interface CompleteSaleParams {
  tenantId: string;
  sellerId: string;
  items: CartItem[];
  payments: { method: PaymentMethod; amount: number }[];
  clientId?: string | null;
  globalDiscountPercent?: number;
  finalTotal?: number;
  notes?: string;
  /** ID de la sucursal/ubicación donde se realiza la venta */
  locationId?: string | null;
}

export interface SaleRecord {
  id: string;
  tenantId: string;
  ticketNumber: string;
  clientId: string | null;
  clientName: string | null;
  sellerName: string | null;
  locationId?: string | null;
  locationName?: string | null;
  subtotal: number;
  discountAmount: number;
  shippingAmount?: number;
  total: number;
  status: string;
  notes: string | null;
  createdAt: string;
  items: SaleItemRecord[];
  payments: SalePaymentRecord[];
}

export interface SaleItemRecord {
  id: string;
  variantId: string;
  sku: string;
  productName: string;
  colorName: string | null;
  sizeName: string | null;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  subtotal: number;
}

export interface SalePaymentRecord {
  id: string;
  method: PaymentMethod;
  amount: number;
}

function notifySale(tenantId: string, ticketNumber: string, items: CartItem[], total: number, saleId: string) {
  const totalItems = items.reduce((sum, item) => sum + item.quantity, 0);
  const totalFormatted = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(total);
  fetch("/api/push/send-sale", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId, ticketNumber, total: totalFormatted, totalItems, saleId }),
  }).catch(() => {}); // La notificación no bloquea el registro de la venta.
}

export const salesService = {
  /**
   * Completa una venta de forma atomica:
   * 1. Genera numero de ticket
   * 2. Inserta venta principal
   * 3. Inserta detalle por cada item
   * 4. Inserta pagos
   * 5. Registra movimiento de inventario tipo VENTA por cada item
   */
  async completeSale(
    params: CompleteSaleParams
  ): Promise<{ success: boolean; saleId?: string; ticketNumber?: string; error?: string }> {
    const { items, finalTotal, globalDiscountPercent = 0 } = params;
    const { subtotal, discountAmount, total } = calculateSaleTotals(items, globalDiscountPercent, finalTotal);
    if (finalTotal !== undefined) {
      if (!Number.isFinite(finalTotal) || finalTotal !== roundSaleAmount(finalTotal) || finalTotal <= 0 || finalTotal > subtotal) {
        return { success: false, error: "El total ajustado debe ser mayor a cero y no superar el subtotal." };
      }
      const paid = params.payments.reduce((sum, payment) => sum + payment.amount, 0);
      if (roundSaleAmount(paid) !== finalTotal) {
        return { success: false, error: "Los pagos no coinciden con el total ajustado." };
      }
    }

    const checkoutTarget = checkoutTargetForTenant(params.tenantId);
    const live = checkoutTarget !== "test";
    if (checkoutTarget) {
      const { data, error } = await supabase.rpc(live ? "checkout_complete_live_pos_sale" : "checkout_complete_test_pos_sale", {
        p_seller_id: params.sellerId,
        p_items: params.items.map((item) => ({
          variantId: item.variantId, quantity: item.quantity,
          unitPrice: item.unitPrice, discountPercent: item.discountPercent,
        })),
        p_payments: params.payments,
        p_client_id: params.clientId || null,
        p_discount: finalTotal === undefined ? globalDiscountPercent : getSaleAdjustmentPercent(items, finalTotal),
        p_notes: params.notes ?? "",
        p_location_id: params.locationId || null,
      });
      // Before the live setup is activated, Betel still uses its existing sales flow.
      if (!live || (data !== null && data !== undefined) || (error && error.code !== "PGRST202")) {
        if (error || !data?.saleId || !data?.ticketNumber) {
          return { success: false, error: error?.message || "No se pudo completar la venta." };
        }
        if (live) {
          notifySale(params.tenantId, data.ticketNumber, params.items, total, data.saleId);
        }
        return { success: true, saleId: data.saleId, ticketNumber: data.ticketNumber };
      }
    }

    const { data: atomicData, error: atomicError } = await supabase.rpc("complete_pos_sale", {
      p_seller_id: params.sellerId,
      p_items: params.items.map((item) => ({
        variantId: item.variantId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountPercent: item.discountPercent,
      })),
      p_payments: params.payments,
      p_client_id: params.clientId || null,
      p_discount: finalTotal === undefined ? globalDiscountPercent : getSaleAdjustmentPercent(items, finalTotal),
      p_notes: params.notes ?? "",
      p_location_id: params.locationId || null,
    });

    if (atomicError || !atomicData?.saleId || !atomicData?.ticketNumber) {
      return {
        success: false,
        error: atomicError?.message || "No se pudo completar la venta.",
      };
    }

    notifySale(params.tenantId, atomicData.ticketNumber, params.items, total, atomicData.saleId);

    return {
      success: true,
      saleId: atomicData.saleId,
      ticketNumber: atomicData.ticketNumber,
    };
  },


  /**
   * Obtiene el historial de ventas del tenant
   */
  async getSalesHistory(
    tenantId: string,
    limit: number = 50
  ): Promise<SaleRecord[]> {
    if (!tenantId) return [];

    const { data, error } = await supabase
      .from("ventas")
      .select(`
        *,
        clientes(full_name),
        seller:user_profiles!seller_id(full_name),
        ubicaciones(id, name),
        detalle_ventas(
          id,
          variant_id,
          quantity,
          unit_price,
          discount_pct,
          subtotal,
          variantes_producto(
            sku,
            productos(name),
            colores(name),
            tallas(name)
          )
        ),
        pagos_venta(
          id,
          method,
          amount
        )
      `)
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      if (error.message) {
        console.warn("Aviso al obtener historial de ventas:", error.message);
      }
      return [];
    }

    return (data || []).map((row: any) => ({
      id: row.id,
      tenantId: row.tenant_id,
      ticketNumber: row.ticket_number,
      clientId: row.client_id,
      clientName: row.clientes?.full_name || null,
      sellerName: row.seller?.full_name || row.user_profiles?.full_name ||
        (row.ticket_number?.startsWith("WEB-") ? "Catálogo · Mercado Pago" : null),
      locationId: row.location_id || null,
      locationName: row.ubicaciones?.name || null,
      subtotal: Number(row.subtotal),
      discountAmount: Number(row.discount_amount),
      shippingAmount: Number(row.shipping_amount ?? 0),
      total: Number(row.total),
      status: row.status,
      notes: row.notes,
      createdAt: row.created_at,
      items: (row.detalle_ventas || []).map((d: any) => {
        const v = d.variantes_producto;
        return {
          id: d.id,
          variantId: d.variant_id,
          sku: v?.sku || "S/SKU",
          productName: v?.productos?.name || "Producto",
          colorName: v?.colores?.name || null,
          sizeName: v?.tallas?.name || null,
          quantity: d.quantity,
          unitPrice: Number(d.unit_price),
          discountPct: Number(d.discount_pct),
          subtotal: Number(d.subtotal),
        };
      }),
      payments: (row.pagos_venta || []).map((p: any) => ({
        id: p.id,
        method: p.method as PaymentMethod,
        amount: Number(p.amount),
      })),
    }));
  },

  /**
   * Cancela una venta (admin only) y devuelve el stock de forma atómica en BD.
   */
  async cancelSale(
    _tenantId: string,
    saleId: string,
    _sellerId: string
  ): Promise<{ success: boolean; error?: string }> {
    const { error } = await supabase.rpc("cancel_sale_atomic", {
      p_sale_id: saleId,
    });

    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return {
          success: false,
          error:
            "Falta aplicar la migración 038_bloque2_integridad_operaciones.sql en Supabase para cancelar ventas con devolución de stock.",
        };
      }
      return { success: false, error: error.message };
    }

    return { success: true };
  },

  /**
   * Obtiene metricas rapidas de ventas
   */
  async getSalesMetrics(tenantId: string): Promise<{
    salesToday: number;
    revenueToday: number;
    salesThisWeek: number;
    revenueThisWeek: number;
  }> {
    const today = new Date().toISOString().split("T")[0];
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().split("T")[0];

    const { data, error } = await supabase
      .from("ventas")
      .select("total, created_at")
      .eq("tenant_id", tenantId)
      .eq("status", "completed")
      .gte("created_at", weekAgo);

    if (error || !data) {
      return { salesToday: 0, revenueToday: 0, salesThisWeek: 0, revenueThisWeek: 0 };
    }

    let salesToday = 0;
    let revenueToday = 0;
    let salesThisWeek = 0;
    let revenueThisWeek = 0;

    data.forEach((row: any) => {
      const saleDate = row.created_at.split("T")[0];
      const amount = Number(row.total);

      salesThisWeek++;
      revenueThisWeek += amount;

      if (saleDate === today) {
        salesToday++;
        revenueToday += amount;
      }
    });

    return { salesToday, revenueToday, salesThisWeek, revenueThisWeek };
  },
};
