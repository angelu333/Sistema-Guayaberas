"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Clock, Package, RefreshCw, Shirt } from "lucide-react";
import { checkoutStores, type CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { ItemPhoto } from "@/components/catalogo/PublicCheckout";
import { carrierTrackingUrl } from "@/lib/mercado-pago/shipping";

const statuses: Record<string, string> = {
  pending: "Pago pendiente", paid: "Pago de prueba confirmado", rejected: "Pago rechazado",
  cancelled: "Pago cancelado o vencido", refunded: "Pago reembolsado",
  partially_refunded: "Reembolso parcial", review: "Pedido en revisión",
};
const shipments: Record<string, string> = { preparing: "Por preparar", shipped: "Enviado", delivered: "Entregado" };
const money = (cents: number) => (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

type Order = {
  status: string; subtotalCents: number; shippingCents: number; totalCents: number;
  fulfillment: string; tracking: string | null; carrier?: string | null; verifying: boolean;
  buyer: { name: string; street: string; exterior: string; interior: string; neighborhood: string; city: string; state: string; postalCode: string };
  items: { title: string; quantity: number; variantId: string; unitCents: number; imageUrl?: string | null }[];
};

export function OrderConfirmation({ params, target = "test" }: { params: Promise<{ id: string }>; target?: CheckoutTarget }) {
  const { id } = use(params);
  const store = checkoutStores[target];
  const live = target !== "test";
  const endpoint = store.api;
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const token = window.location.hash.slice(1).match(/^([A-Za-z0-9_-]{43})(?:[?&].*)?$/)?.[1];
      if (!token) throw new Error("Abre el enlace privado completo para consultar tu pedido.");
      const res = await fetch(endpoint + "/order/" + id, {
        method: "POST", headers: { "X-Order-Token": token }, cache: "no-store", signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo abrir este pedido.");
      if (!signal?.aborted) { setOrder(data); setError(""); }
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "No se pudo consultar el pago.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [endpoint, id]);

  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => void load(controller.signal), 0);
    return () => { window.clearTimeout(initial); controller.abort(); };
  }, [load]);

  const waiting = order?.status === "pending" || order?.verifying === true;
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    const interval = window.setInterval(() => { if (!document.hidden) void load(controller.signal); }, 30000);
    return () => { window.clearInterval(interval); controller.abort(); };
  }, [waiting, load]);

  const paid = order?.status === "paid";
  const paymentStatus = order && (live && paid ? "Pago confirmado" : statuses[order.status] ?? "Pedido en revisión");
  const buyer = order?.buyer;
  const trackingUrl = carrierTrackingUrl(order?.carrier);
  const address = buyer && [buyer.street, buyer.exterior, buyer.interior && "Int. " + buyer.interior].filter(Boolean).join(" ");
  return <main className="min-h-screen bg-[#f6f5f0] px-4 py-8 text-[#26362e] sm:py-14">
    <div className="mx-auto max-w-4xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm">
        <Link href={"/catalogo/" + store.slug} className="inline-flex items-center gap-2 font-medium"><ArrowLeft size={16} /> Volver al catálogo</Link>
        <span className="text-[#535e55]">{live ? store.name + " · Compra en línea" : "Betel · Compra de prueba"}</span>
      </div>
      <div className="rounded-2xl border border-[#dedfd6] bg-white">
        <header className="rounded-t-2xl border-b border-[#dedfd6] bg-[#edf0e9] px-5 py-7 sm:px-8 sm:py-9">
          <div className="flex items-start gap-4">
            <span className="grid size-11 shrink-0 place-items-center rounded-full border border-[#bdc9bd] bg-white">{paid ? <Check size={22} /> : <Clock size={21} />}</span>
            <div className="min-w-0" aria-live="polite">
              <p className="text-sm font-medium">{paymentStatus || (error ? "Consulta del pedido" : "Consultando pedido")}</p>
              <h1 className="mt-2 break-words font-serif text-3xl leading-tight sm:text-4xl">{paid && buyer?.name ? "Gracias por tu compra, " + buyer.name : "Tu pedido en " + (live ? store.name : "Betel")}</h1>
              {paid && <p className="mt-2 text-sm text-[#535e55]">Consulta el estado de tu envío y conserva tu folio.</p>}
            </div>
          </div>
        </header>
        <div className="space-y-6 p-5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 text-sm"><span className="block font-medium">Folio del pedido</span><span className="mt-1 block break-all font-mono text-xs text-[#535e55]">{id}</span></p>
            <button type="button" disabled={busy} onClick={() => { setBusy(true); void load(); }} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-[#cdd4cb] px-3 text-sm font-medium hover:bg-[#edf0e9] disabled:opacity-50">
              <RefreshCw size={15} className={busy ? "animate-spin" : undefined} /> {busy ? "Consultando…" : "Consultar pago"}
            </button>
          </div>
          {error && <p role="alert" className="rounded-md bg-[#f5ede8] p-3 text-sm text-[#843d32]">{error}</p>}
          {order?.verifying && <p role="status" className="rounded-md bg-[#f2f0e9] p-3 text-sm">La consulta a Mercado Pago tardó más de lo esperado. Se muestra el último estado confirmado.</p>}
          {order && <div className="grid items-start gap-5 sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <section className="rounded-xl border border-[#dedfd6] p-4">
              <h2 className="font-serif text-2xl">Resumen de compra</h2>
              <ul className="mt-2 divide-y divide-[#eeeee8]">
                {order.items.map((item) => <li key={item.variantId} className="flex items-center gap-3 py-3">
                  <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-md bg-[#eeeee8] text-[#535e55]">
                    {item.imageUrl ? <ItemPhoto key={item.imageUrl} src={item.imageUrl} /> : <Shirt size={22} aria-hidden="true" />}
                  </span>
                  <div className="min-w-0 text-sm"><p className="font-medium">{item.title}</p><p className="text-[#535e55]">Cantidad {item.quantity}</p></div>
                </li>)}
              </ul>
              <dl className="space-y-2 border-t border-[#eeeee8] pt-3 text-sm">
                <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(order.subtotalCents)}</dd></div>
                <div className="flex justify-between"><dt>Envío</dt><dd>{money(order.shippingCents)}</dd></div>
                <div className="flex justify-between border-t border-[#eeeee8] pt-3 text-base font-semibold"><dt>Total</dt><dd>{money(order.totalCents)} MXN</dd></div>
              </dl>
            </section>
            <section className="space-y-4 rounded-xl border border-[#dedfd6] p-4">
              <h2 className="flex items-center gap-2 font-serif text-2xl"><Package size={20} /> Envío</h2>
              {buyer && <address className="break-words text-sm leading-relaxed not-italic text-[#535e55]">
                <span className="font-medium text-[#26362e]">{buyer.name}</span><br />{address}<br />{buyer.neighborhood}, {buyer.city}<br />{buyer.state}, CP {buyer.postalCode}
              </address>}
              <div className="border-t border-[#eeeee8] pt-3 text-sm">
                <p className="font-medium">{paid ? shipments[order.fulfillment] ?? "Por preparar" : "Consulta el estado del pago"}</p>
                {order.tracking && <p className="mt-1 break-words text-[#535e55]">{order.carrier && <>{order.carrier} · </>}Guía <span className="break-all">{order.tracking}</span></p>}
                {order.tracking && trackingUrl && <a className="mt-2 inline-block underline underline-offset-4" href={trackingUrl} target="_blank" rel="noreferrer">Rastrear mi pedido</a>}
              </div>
            </section>
          </div>}
          <p className="text-xs text-[#535e55]">Conserva este enlace privado para volver a consultar tu compra.</p>
        </div>
      </div>
    </div>
  </main>;
}
