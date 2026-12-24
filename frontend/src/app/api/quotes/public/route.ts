import { randomInt } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { sendPushToTenant } from "@/lib/push/send-push";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  "";

function getAdminClient() {
  if (!SUPABASE_URL) {
    throw new Error(
      "La variable NEXT_PUBLIC_SUPABASE_URL no está configurada en este despliegue."
    );
  }
  if (!SERVICE_ROLE_KEY) {
    throw new Error(
      "La variable SUPABASE_SERVICE_ROLE_KEY no está configurada en este despliegue."
    );
  }
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

const publicQuoteSchema = z.object({
  tenantId: z.string().uuid("tenantId requerido"),
  clientName: z.string().trim().max(120).optional().nullable(),
  clientPhone: z.string().trim().max(30).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  validDays: z.coerce.number().int().min(1).max(90).optional().default(15),
  items: z
    .array(
      z.object({
        variantId: z.string().uuid("Variante inválida"),
        quantity: z.coerce.number().int().min(1).max(1000),
        unitPrice: z.number().optional(),
      })
    )
    .min(1, "La cotización debe incluir al menos un artículo")
    .max(100, "La cotización excede el máximo de artículos permitidos"),
});

const QUOTE_MAX_PER_WINDOW = 15;
const TEN_MINUTES_MS = 10 * 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const limit = checkRateLimit(`public-quote:${clientIp}`, QUOTE_MAX_PER_WINDOW, TEN_MINUTES_MS);
    if (!limit.allowed) {
      return NextResponse.json(
        { success: false, error: "Demasiadas solicitudes de cotización. Intenta nuevamente en unos minutos." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = publicQuoteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Datos de cotización inválidos.",
        },
        { status: 400 }
      );
    }

    const { tenantId, clientName, clientPhone, items, notes, validDays } = parsed.data;
    const supabaseAdmin = getAdminClient();

    // Verificar que la empresa esté activa antes de cotizar o disparar notificaciones
    const { data: tenantRow, error: tenantErr } = await supabaseAdmin
      .from("tenants")
      .select("id, is_active")
      .eq("id", tenantId)
      .eq("is_active", true)
      .maybeSingle();

    if (tenantErr) {
      console.error("[API/QUOTES/PUBLIC] Error verificando empresa:", tenantErr);
      return NextResponse.json(
        { success: false, error: "No se pudo verificar la tienda." },
        { status: 500 }
      );
    }
    if (!tenantRow) {
      return NextResponse.json(
        { success: false, error: "La tienda no está disponible." },
        { status: 404 }
      );
    }

    // Generar número de cotización único (COT-YYYYMMDD-XXXXXX)
    const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const randomSuffix = randomInt(100000, 999999);
    const quoteNumber = `COT-${todayStr}-${randomSuffix}`;

    // Consultar precios reales en el servidor (nunca confiar en unitPrice del cliente).
    const variantIds = [...new Set(items.map((i) => i.variantId))];
    const { data: variantRows, error: variantErr } = await supabaseAdmin
      .from("variantes_producto")
      .select("id, sale_price, is_active, productos!inner(is_active, tenant_id)")
      .eq("tenant_id", tenantId)
      .in("id", variantIds);

    if (variantErr) {
      return NextResponse.json(
        { success: false, error: "No se pudieron verificar los precios." },
        { status: 500 }
      );
    }

    const priceByVariant = new Map<string, number>();
    for (const row of (variantRows || []) as Array<{
      id: string;
      sale_price: number | string | null;
      is_active: boolean;
      productos: { is_active: boolean; tenant_id: string } | Array<{ is_active: boolean; tenant_id: string }>;
    }>) {
      const prod = Array.isArray(row.productos) ? row.productos[0] : row.productos;
      if (row.is_active && prod?.is_active && prod?.tenant_id === tenantId) {
        priceByVariant.set(row.id, Number(row.sale_price || 0));
      }
    }

    let totalPieces = 0;
    let rawSubtotal = 0;
    const detailRows = [];
    for (const item of items) {
      const serverPrice = priceByVariant.get(item.variantId);
      if (serverPrice === undefined || serverPrice <= 0) {
        return NextResponse.json(
          { success: false, error: "Uno o más artículos no están disponibles o no pertenecen a esta tienda." },
          { status: 400 }
        );
      }
      const q = item.quantity;
      totalPieces += q;
      const lineSubtotal = Math.round(q * serverPrice * 100) / 100;
      rawSubtotal += lineSubtotal;
      detailRows.push({
        tenant_id: tenantId,
        variant_id: item.variantId,
        quantity: q,
        unit_price: serverPrice,
        discount_percent: 0,
        final_unit_price: serverPrice,
        subtotal: lineSubtotal,
      });
    }
    rawSubtotal = Math.round(rawSubtotal * 100) / 100;

    // Insertar cotización usando service role (bypasea RLS)
    const { data: quote, error: quoteErr } = await supabaseAdmin
      .from("cotizaciones")
      .insert({
        tenant_id: tenantId,
        quote_number: quoteNumber,
        client_name: (clientName || "Cliente Catálogo Digital").trim(),
        client_phone: clientPhone?.trim() || null,
        status: "draft",
        total_pieces: totalPieces,
        subtotal: rawSubtotal,
        discount_amount: 0,
        total_amount: rawSubtotal,
        valid_days: validDays,
        notes: notes?.trim() || "Cotización registrada automáticamente desde el Catálogo Digital Público",
        created_by: null,
      })
      .select("id")
      .single();

    if (quoteErr || !quote) {
      console.error("[API/QUOTES/PUBLIC] Error al insertar en cotizaciones:", quoteErr);
      return NextResponse.json(
        { success: false, error: "Error al crear la cotización." },
        { status: 500 }
      );
    }

    // Insertar detalles de la cotización
    const detailsWithQuoteId = detailRows.map((d) => ({ ...d, quote_id: quote.id }));
    const { error: detailErr } = await supabaseAdmin
      .from("detalle_cotizaciones")
      .insert(detailsWithQuoteId);

    if (detailErr) {
      console.error("[API/QUOTES/PUBLIC] Error al insertar detalle_cotizaciones:", detailErr);
      await supabaseAdmin.from("cotizaciones").delete().eq("id", quote.id);
      return NextResponse.json(
        { success: false, error: "Error al guardar el detalle de la cotización." },
        { status: 500 }
      );
    }

    console.log(`[API/QUOTES/PUBLIC] Cotización creada con éxito: ${quoteNumber} (${quote.id}) para tenant: ${tenantId}`);

    // Notificar al tenant desde el servidor tras crear una cotización válida.
    await sendPushToTenant(tenantId, {
      title: "Nueva Cotizacion Recibida",
      body: `Folio ${quoteNumber} — ${totalPieces} prenda${totalPieces !== 1 ? "s" : ""} ($${Number(rawSubtotal).toLocaleString("es-MX", { minimumFractionDigits: 2 })} MXN) desde el Catalogo Digital`,
      tag: `cotizacion-${quoteNumber}`,
      data: {
        url: "/ventas",
        type: "sale",
        quoteNumber,
      },
    }).catch((err) => {
      console.warn("[API/QUOTES/PUBLIC] No se pudo enviar notificación push:", err);
    });

    return NextResponse.json({
      success: true,
      quoteId: quote.id,
      quoteNumber,
    });
  } catch (error: unknown) {
    console.error("[API/QUOTES/PUBLIC] Error crítico en POST:", error);
    return NextResponse.json(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
