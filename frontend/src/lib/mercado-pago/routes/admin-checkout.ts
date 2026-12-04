import { checkoutStores, type CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  checkoutConfig, checkoutHeaders, CheckoutError, checkoutAdmin, checkoutInstallation,
  getOrder, reconcile, assertSeller, createProviderOrder, cancelOrder,
  checkoutWithConnection, saveConnection, credentialsSchema, limit, installationTable,
} from "@/lib/mercado-pago/checkout";

export async function GET(target: CheckoutTarget, req: NextRequest) {
  const config = checkoutConfig(target);
  if (!config || req.nextUrl.origin !== config.origin) return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  try {
    await checkoutAdmin(config);
    const installation = await checkoutInstallation(config);
    const view = req.nextUrl.searchParams.get("view");
    const orderFields = "id,buyer,items,total_cents,shipping_cents,status,fulfillment,tracking,created_at,webhook_verified";
    const { data, error } = view === "settings" ? { data: [], error: null } : await config.db.from("checkout_orders")
      .select(target === "avaris" ? orderFields + ",carrier" : orderFields)
      .eq("tenant_id", config.tenantId).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    let sellerId: string | null = null;
    if (view !== "orders") {
      try { sellerId = await assertSeller(await checkoutWithConnection(config)); } catch { /* Configuration is shown as pending. */ }
    }
    const locations = target !== "test" && view !== "orders"
      ? await config.db.from("ubicaciones").select("id,name")
        .eq("tenant_id", config.tenantId).eq("is_active", true).order("name")
      : { data: [], error: null };
    if (locations.error) throw locations.error;
    return NextResponse.json({ installation, sellerId, orders: data, locations: locations.data,
      canConnect: Boolean(config.credentialKey), pilotOnly: target !== "test" && Boolean(config.pilotKey),
      webhookUrl: config.origin + checkoutStores[target].api + "/webhook" }, { headers: checkoutHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof CheckoutError ? error.message : "No se pudo cargar el panel." },
      { status: error instanceof CheckoutError ? error.status : 503, headers: checkoutHeaders });
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("connect"), credentials: credentialsSchema }).strict(),
  z.object({ action: z.literal("disconnect") }).strict(),
  z.object({ action: z.literal("reconcile"), id: z.uuid() }).strict(),
  z.object({ action: z.literal("cancel"), id: z.uuid() }).strict(),
  z.object({
    action: z.literal("fulfillment"), id: z.uuid(),
    fulfillment: z.enum(["shipped", "delivered"]), tracking: z.string().trim().min(1).max(120),
    carrier: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N} .&'()\-]+$/u).optional(),
  }).strict(),
  z.object({
    action: z.literal("settings"), accepting: z.boolean(),
    shippingCents: z.int().min(0).max(100000),
    postalCodes: z.array(z.string().regex(/^\d{5}$/)).min(1).max(100).optional(),
    locationId: z.uuid().optional(),
  }).strict(),
]);

export async function POST(target: CheckoutTarget, req: NextRequest) {
  const config = checkoutConfig(target);
  if (!config || req.nextUrl.origin !== config.origin || req.headers.get("origin") !== config.origin) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    const admin = await checkoutAdmin(config);
    await checkoutInstallation(config);
    if (Number(req.headers.get("content-length") || 0) > 4096) throw new CheckoutError("Solicitud demasiado grande.", 413);
    const raw = await req.text();
    if (raw.length > 4096) throw new CheckoutError("Solicitud demasiado grande.", 413);
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { throw new CheckoutError("Revisa los datos.", 400); }
    const action = actionSchema.safeParse(payload);
    if (!action.success) throw new CheckoutError("Revisa los datos.", 400);
    const body = action.data;
    if (body.action === "connect") {
      await limit(config, "connect:" + admin.id, 8);
      const sellerId = await saveConnection(config, body.credentials);
      return NextResponse.json({ ok: true, sellerId }, { headers: checkoutHeaders });
    }
    if (body.action === "disconnect") {
      const { data, error } = await config.db.rpc("checkout_disconnect_mercado_pago", { p_tenant: config.tenantId });
      if (error) throw new CheckoutError("No se pudo desvincular Mercado Pago.");
      if (!data) throw new CheckoutError("Aún hay pedidos por resolver. Pausa las compras y revisa Pedidos y envíos antes de desvincular.", 409);
      return NextResponse.json({ ok: true }, { headers: checkoutHeaders });
    }
    if (body.action === "settings") {
      const values: { accepting_orders: boolean; shipping_cents: number; location_id?: string; postal_codes?: string[] } = {
        accepting_orders: body.accepting, shipping_cents: body.shippingCents,
      };
      if (target !== "test") {
        if (!body.locationId) throw new CheckoutError("Selecciona la sucursal que preparará los pedidos.", 400);
        const { data: location } = await config.db.from("ubicaciones").select("id")
          .eq("id", body.locationId).eq("tenant_id", config.tenantId).eq("is_active", true).maybeSingle();
        if (!location) throw new CheckoutError("Selecciona una sucursal activa de esta tienda.", 400);
        if (body.accepting) await assertSeller(await checkoutWithConnection(config));
        values.location_id = body.locationId;
      } else {
        if (!body.postalCodes) throw new CheckoutError("Agrega los códigos postales de Betel Pruebas.", 400);
        if (body.accepting) await assertSeller(await checkoutWithConnection(config));
        values.postal_codes = [...new Set(body.postalCodes)];
      }
      const { error, data } = await config.db.from(installationTable(config.mode))
        .update(values)
        .eq("tenant_id", config.tenantId).select("tenant_id").maybeSingle();
      if (error || !data) throw new CheckoutError("No se pudo guardar la cobertura.");
    } else {
      const avarisShipment = target === "avaris" && body.action === "fulfillment" && body.fulfillment === "shipped";
      if (avarisShipment && !body.carrier) throw new CheckoutError("Selecciona la paquetería del envío.", 400);
      const stored = await getOrder(config, body.id);
      if (body.action === "fulfillment" && (!stored.provider_id || stored.status !== "paid" || !stored.sale_id)) {
        throw new CheckoutError("El pedido debe tener un pago confirmado antes de registrar el envío.", 409);
      }
      const connected = await checkoutWithConnection(config);
      const bound = stored.provider_id ? stored : await createProviderOrder(connected, stored);
      const order = body.action === "cancel" ? await cancelOrder(connected, bound) : await reconcile(connected, bound, false, body.action === "fulfillment");
      if (body.action === "fulfillment") {
        // reconcile() just verified the payment against the provider's API.
        if (order.status !== "paid" || !order.sale_id ||
          (body.fulfillment === "delivered" && order.fulfillment !== "shipped") ||
          (body.fulfillment === "shipped" && order.fulfillment !== "preparing")) {
          throw new CheckoutError("Verifica el pago y el estado del envio antes de continuar.", 409);
        }
        const { error, data } = await config.db.from("checkout_orders")
          .update({
            fulfillment: body.fulfillment,
            tracking: body.fulfillment === "delivered" && target === "avaris" ? order.tracking : body.tracking,
            ...(avarisShipment ? { carrier: body.carrier } : {}),
          })
          .eq("id", body.id).eq("tenant_id", config.tenantId)
          .eq("status", "paid").eq("sale_id", order.sale_id).eq("fulfillment", order.fulfillment).select("id").maybeSingle();
        if (error || !data) throw new CheckoutError("El pedido cambio. Actualiza la pantalla.", 409);
      }
    }
    return NextResponse.json({ ok: true }, { headers: checkoutHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof CheckoutError ? error.message : "No se pudo guardar el cambio." },
      { status: error instanceof CheckoutError ? error.status : 503, headers: checkoutHeaders });
  }
}
