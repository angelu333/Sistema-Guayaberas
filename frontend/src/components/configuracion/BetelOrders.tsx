"use client";

import { useEffect, useState } from "react";
import { ClipboardList, PackageCheck, RefreshCw, Truck } from "lucide-react";

import { Button } from "@/components/ui";
import { carrierTrackingUrl, shippingCarriers } from "@/lib/mercado-pago/shipping";
import { checkoutStores, type CheckoutTarget } from "@/lib/mercado-pago/storefront";

const columns = [
  { key: "preparing", label: "Por preparar", icon: ClipboardList },
  { key: "shipped", label: "Enviados", icon: Truck },
  { key: "delivered", label: "Entregados", icon: PackageCheck },
] as const;
const paymentLabels: Record<string, string> = {
  pending: "Pago pendiente", paid: "Pagado", rejected: "Pago rechazado", cancelled: "Cancelado",
  refunded: "Reembolsado", partially_refunded: "Reembolso parcial", review: "Requiere revisión",
};
type Order = {
  id: string; status: string; total_cents: number; created_at: string; tracking: string | null; fulfillment: string;
  carrier?: string | null;
  webhook_verified: boolean; buyer: Record<string, string>; items: { title: string; quantity: number }[];
};
type Action =
  | { action: "reconcile" | "cancel"; id: string }
  | { action: "fulfillment"; id: string; tracking: string; fulfillment: "shipped" | "delivered"; carrier?: string };
const money = (cents: number) => (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

async function fetchOrders(endpoint: string, signal?: AbortSignal): Promise<Order[]> {
  const res = await fetch(endpoint + "?view=orders", { cache: "no-store", signal });
  if (!res.ok) throw new Error("No se pudo consultar el tablero. Verifica tu sesión e inténtalo de nuevo.");
  const data = await res.json();
  return data.orders;
}

const shippingInput = "mt-1 min-h-10 w-full rounded-md border border-[#cdd4cb] px-3 focus:ring-2 focus:ring-[#486253]/30";

function ShipmentForm({ withCarrier, busy, onShip }: {
  withCarrier: boolean;
  busy: boolean;
  onShip: (tracking: string, carrier?: string) => void;
}) {
  const [carrier, setCarrier] = useState("");
  return <form className="space-y-2" onSubmit={(event) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const tracking = String(fields.get("tracking") ?? "").trim();
    const carrierName = carrier === "other" ? String(fields.get("carrierName") ?? "").trim() : carrier;
    if (tracking && (!withCarrier || carrierName)) onShip(tracking, withCarrier ? carrierName : undefined);
  }}>
    {withCarrier && <>
      <label className="block text-sm font-medium">Paquetería
        <select className={shippingInput} required value={carrier} onChange={(event) => setCarrier(event.target.value)}>
          <option value="">Selecciona la paquetería</option>
          {shippingCarriers.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          <option value="other">Otra paquetería</option>
        </select>
      </label>
      {carrier === "other" && <label className="block text-sm font-medium">Nombre de la paquetería
        <input className={shippingInput} name="carrierName" required maxLength={80} />
      </label>}
    </>}
    <label className="block text-sm font-medium">Número de guía
      <input className={shippingInput} name="tracking" required maxLength={120} />
    </label>
    <Button type="submit" size="sm" fullWidth disabled={busy}>Marcar como enviado</Button>
  </form>;
}

export function BetelOrders({ target = "test" }: { target?: CheckoutTarget }) {
  const endpoint = checkoutStores[target].adminApi;
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPayment, setShowPayment] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchOrders(endpoint, ctrl.signal)
      .then((data) => { if (!ctrl.signal.aborted) { setOrders(data); setReady(true); } })
      .catch((cause) => { if (!ctrl.signal.aborted) setError(cause.message); });
    return () => ctrl.abort();
  }, [endpoint]);

  async function update(body?: Action) {
    setBusy(true); setError(""); setNotice("");
    try {
      if (body) {
        const response = await fetch(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudo actualizar el pedido.");
      }
      setOrders(await fetchOrders(endpoint));
      setReady(true);
      setNotice(body?.action === "fulfillment" ? "Estado del envío actualizado." : "Pedidos actualizados.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar el tablero.");
    } finally { setBusy(false); }
  }

  function orderCard(order: Order) {
    const { buyer } = order;
    const payment = paymentLabels[order.status] ?? "En revisión";
    const trackingUrl = carrierTrackingUrl(order.carrier);
    return <article key={order.id} className="space-y-3 rounded-lg border border-[#dedfd6] bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-[#26362e]">{buyer.name}</h3>
          <p title={order.id} className="mt-1 font-mono text-xs text-[#535e55]">#{order.id.slice(0, 8).toUpperCase()}</p>
        </div>
        <span className="shrink-0 rounded-md bg-[#edf0e9] px-2 py-1 text-xs font-medium text-[#364e40]">{payment}</span>
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <time dateTime={order.created_at} className="text-[#535e55]">{new Date(order.created_at).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" })}</time>
        <span className="font-semibold">{money(order.total_cents)}</span>
      </div>
      <ul className="space-y-1 border-y border-[#eeeee8] py-3 text-sm">{order.items.map((item, index) => <li key={index}>{item.quantity} × {item.title}</li>)}</ul>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Dirección y contacto</summary>
        <address className="mt-2 break-words leading-relaxed not-italic text-[#535e55]">
          {buyer.street} {buyer.exterior}{buyer.interior && " Int. " + buyer.interior}<br />
          {buyer.neighborhood}, {buyer.city}, {buyer.state}, CP {buyer.postalCode}<br />
          {buyer.phone}<br />{buyer.email}
          {buyer.references && <p className="mt-1">Referencias: {buyer.references}</p>}
        </address>
      </details>
      {order.tracking && <div className="space-y-1 text-sm text-[#535e55]">
        <p className="break-words">{order.carrier && <>{order.carrier} · </>}Guía <span className="break-all font-mono">{order.tracking}</span></p>
        {trackingUrl && <a className="underline underline-offset-4" href={trackingUrl} target="_blank" rel="noreferrer">Rastrear envío</a>}
      </div>}
      {order.status === "paid" && order.fulfillment === "preparing" && <ShipmentForm withCarrier={target === "avaris"} busy={busy}
        onShip={(tracking, carrier) => void update({ action: "fulfillment", id: order.id, tracking, carrier, fulfillment: "shipped" })} />}
      {order.status === "paid" && order.fulfillment === "shipped" && order.tracking &&
        <Button size="sm" fullWidth disabled={busy} onClick={() => void update({ action: "fulfillment", id: order.id, tracking: order.tracking ?? "", fulfillment: "delivered" })}>Marcar como entregado</Button>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <button type="button" disabled={busy} className="font-medium text-[#405849] underline underline-offset-4 disabled:opacity-50" onClick={() => void update({ action: "reconcile", id: order.id })}>Consultar pago</button>
        {order.status === "pending" && <button type="button" disabled={busy} className="text-[#843d32] underline underline-offset-4 disabled:opacity-50" onClick={() => {
          if (window.confirm("¿Cancelar este intento de pago?")) void update({ action: "cancel", id: order.id });
        }}>Cancelar intento</button>}
      </div>
    </article>;
  }

  const nonPaid = orders.filter((order) => order.status !== "paid" && order.fulfillment === "preparing");
  return <div>

    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dedfd6] pb-4">
        <p className="text-sm text-[#535e55]">Prepara los pedidos pagados y registra su guía de envío.</p>
        <Button variant="outline" size="sm" onClick={() => void update()} disabled={busy}><RefreshCw size={15} /> Actualizar pedidos</Button>
      </div>
      {error && <p role="alert" className="rounded-md bg-[#f5ede8] p-3 text-sm text-[#843d32]">{error}</p>}
      {notice && <p role="status" className="text-sm text-[#364e40]">{notice}</p>}
      {!ready && !error && <p role="status" className="text-sm">Cargando pedidos…</p>}
      {ready && <>
        <div className="grid items-start gap-4 lg:grid-cols-3">
          {columns.map(({ key, label, icon: Icon }) => {
            const inColumn = orders.filter((order) => order.fulfillment === key && (key !== "preparing" || order.status === "paid"));
            return <section key={key} className="min-w-0 rounded-xl border border-[#dedfd6] bg-[#f0f0ea] p-3">
              <h2 className="mb-3 flex items-center gap-2 px-1 py-2 font-semibold text-[#26362e]"><Icon size={17} /> {label}<span className="ml-auto rounded-md bg-white px-2 py-0.5 text-xs">{inColumn.length}</span></h2>
              <div className="space-y-3">{inColumn.length ? inColumn.map(orderCard) : <p className="rounded-md border border-dashed border-[#cdd4cb] p-4 text-sm text-[#535e55]">Sin pedidos en esta etapa.</p>}</div>
            </section>;
          })}
        </div>
        <section className="rounded-xl border border-[#dedfd6] bg-white p-4">
          <button type="button" className="font-semibold" aria-expanded={showPayment} onClick={() => setShowPayment(!showPayment)}>Otros estados de pago ({nonPaid.length})</button>
          {showPayment && <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{nonPaid.length ? nonPaid.map(orderCard) : <p className="text-sm text-[#535e55]">Sin pagos pendientes o cerrados.</p>}</div>}
        </section>
      </>}
    </div>
  </div>;
}
