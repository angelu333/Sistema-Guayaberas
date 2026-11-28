"use client";

import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";

const paymentLabels: Record<string, { label: string; color: string; bg: string; border: string }> = {
  pending:            { label: "Pendiente de pago",  color: "#B45309", bg: "#FFFBEB", border: "#FDE68A" },
  paid:               { label: "Pagado",              color: "#15803D", bg: "#F0FDF4", border: "#86EFAC" },
  rejected:           { label: "Rechazado",           color: "#B91C1C", bg: "#FEF2F2", border: "#FECACA" },
  cancelled:          { label: "Cancelado",           color: "#6B7280", bg: "#F9FAFB", border: "#E5E7EB" },
  refunded:           { label: "Reembolsado",         color: "#7C3AED", bg: "#F5F3FF", border: "#DDD6FE" },
  partially_refunded: { label: "Reembolso parcial",   color: "#7C3AED", bg: "#F5F3FF", border: "#DDD6FE" },
  review:             { label: "Requiere revisión",   color: "#0369A1", bg: "#F0F9FF", border: "#BAE6FD" },
};

const fulfillmentConfig: Record<string, { icon: string; label: string; columnLabel: string; colBg: string; colBorder: string }> = {
  preparing: { icon: "🧵", label: "Por preparar",   columnLabel: "Por Preparar", colBg: "#FFFBEB", colBorder: "#FDE68A" },
  shipped:   { icon: "🚚", label: "En camino",       columnLabel: "Enviados",     colBg: "#EEF2FF", colBorder: "#C7D2FE" },
  delivered: { icon: "📦", label: "Entregado",       columnLabel: "Entregados",   colBg: "#F0FDF4", colBorder: "#86EFAC" },
};

type Order = {
  id: string; status: string; total_cents: number; created_at: string; tracking: string; fulfillment: string;
  webhook_verified: boolean; buyer: Record<string, string>; items: { title: string; quantity: number }[];
};

function StatusBadge({ status }: { status: string }) {
  const cfg = paymentLabels[status] ?? { label: "Requiere revisión", color: "#6B7280", bg: "#F9FAFB", border: "#E5E7EB" };
  return (
    <span
      className="inline-flex items-center rounded-lg px-2.5 py-0.5 text-[11px] font-extrabold border"
      style={{ color: cfg.color, background: cfg.bg, borderColor: cfg.border }}
    >
      {cfg.label}
    </span>
  );
}

function ShortId({ id }: { id: string }) {
  return <span className="font-mono text-xs text-[#8B7D6B]">{id.slice(0, 8)}…</span>;
}

export default function TestOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(signal?: AbortSignal) {
    try {
      const res = await fetch("/api/admin/test-checkout", { cache: "no-store", signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "El panel solo está disponible para el administrador de pruebas.");
      if (!signal?.aborted) { setOrders(data.orders); setMessage(""); }
    } catch (e) { if (!signal?.aborted) setMessage(e instanceof Error ? e.message : "Error de conexión."); }
  }

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, []);

  async function action(body: object) {
    setBusy(true); setMessage("");
    try {
      const res = await fetch("/api/admin/test-checkout", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo actualizar.");
      await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : "Error de conexión."); }
    finally { setBusy(false); }
  }

  function shipment(e: React.FormEvent<HTMLFormElement>, order: Order) {
    e.preventDefault();
    const tracking = String(new FormData(e.currentTarget).get("tracking") || "");
    void action({ action: "fulfillment", id: order.id, tracking, fulfillment: "shipped" });
  }

  const columns = [
    { key: "preparing", matches: (o: Order) => o.fulfillment === "preparing" || !o.fulfillment },
    { key: "shipped",   matches: (o: Order) => o.fulfillment === "shipped" },
    { key: "delivered", matches: (o: Order) => o.fulfillment === "delivered" },
  ];

  return (
    <div className="flex flex-col min-h-screen" style={{ fontFamily: "'Outfit', sans-serif" }}>
      <Header title="Pedidos y Envíos" subtitle="Gestión de pedidos en línea · Betel Pruebas" />

      <main className="page-container space-y-6">
        {/* Barra de acciones */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-[#8B7D6B]">
              {orders.length} pedido{orders.length !== 1 ? "s" : ""} en total
            </p>
          </div>
          <button
            onClick={() => load()}
            disabled={busy}
            className="flex items-center gap-2 rounded-xl border border-[#DDD9D0] bg-white px-4 py-2 text-xs font-bold text-[#26302B] shadow-sm transition-all hover:border-[#556B5D] hover:bg-[#F0F4F1] disabled:opacity-50 cursor-pointer"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
            </svg>
            Actualizar pedidos
          </button>
        </div>

        {message && (
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            ⚠️ {message}
          </div>
        )}

        {!orders.length && !message && (
          <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-[#DDD9D0] py-16 text-center">
            <span className="mb-3 text-5xl">📭</span>
            <p className="font-extrabold text-[#26302B]">Aún no hay pedidos en línea</p>
            <p className="mt-1 text-sm text-[#8B7D6B]">Cuando tus clientes completen una compra, aparecerán aquí.</p>
          </div>
        )}

        {/* Kanban de pedidos */}
        <div className="grid items-start gap-4 xl:grid-cols-3">
          {columns.map(({ key, matches }) => {
            const cfg = fulfillmentConfig[key];
            const colOrders = orders.filter(matches);
            return (
              <section key={key} className="rounded-3xl border p-4 space-y-3"
                style={{ background: cfg.colBg, borderColor: cfg.colBorder }}>
                {/* Header de columna */}
                <div className="flex items-center gap-2 pb-1">
                  <span className="text-xl">{cfg.icon}</span>
                  <h2 className="font-extrabold text-[#26302B]">{cfg.columnLabel}</h2>
                  <span className="ml-auto flex h-6 w-6 items-center justify-center rounded-full bg-white/70 text-xs font-extrabold text-[#556B5D] border border-white">
                    {colOrders.length}
                  </span>
                </div>

                {colOrders.length === 0 && (
                  <div className="rounded-2xl bg-white/50 py-8 text-center text-xs text-[#B0A99A] border border-white/80">
                    Sin pedidos aquí
                  </div>
                )}

                {colOrders.map((order) => (
                  <div key={order.id} className="overflow-hidden rounded-2xl bg-white shadow-sm border border-white/80">
                    {/* Cabecera de la tarjeta */}
                    <div className="border-b border-[#F0EDE8] bg-[#FAFAF8] px-4 py-3 flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#8B7D6B]">Pedido</p>
                        <ShortId id={order.id} />
                      </div>
                      <StatusBadge status={order.status} />
                    </div>

                    <div className="space-y-3 p-4">
                      {/* Fecha y monto */}
                      <div className="flex items-center justify-between">
                        <p className="text-xs text-[#8B7D6B]">
                          {new Date(order.created_at).toLocaleString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                        </p>
                        <span className="font-extrabold text-sm text-[#26302B]">
                          {(order.total_cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" })}
                        </span>
                      </div>

                      {/* Productos */}
                      <div className="rounded-xl bg-[#F8F6F1] px-3 py-2.5 space-y-1">
                        {order.items.map((item, i) => (
                          <p key={i} className="text-xs font-semibold text-[#26302B]">
                            <span className="font-extrabold text-[#C49A5A]">{item.quantity}×</span> {item.title}
                          </p>
                        ))}
                      </div>

                      {/* Comprador */}
                      <div className="rounded-xl bg-[#F8F6F1] px-3 py-2.5">
                        <p className="text-xs font-extrabold text-[#26302B]">{order.buyer.name}</p>
                        <p className="text-xs text-[#6B7A71] truncate">{order.buyer.email}</p>
                        <p className="text-xs text-[#6B7A71]">{order.buyer.phone}</p>
                      </div>

                      {/* Dirección */}
                      <div className="rounded-xl bg-[#F8F6F1] px-3 py-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#8B7D6B] mb-1">📍 Dirección</p>
                        <p className="text-xs text-[#6B7A71] leading-relaxed">
                          {order.buyer.street} {order.buyer.exterior}
                          {order.buyer.interior ? ` Int. ${order.buyer.interior}` : ""},{" "}
                          {order.buyer.neighborhood}, {order.buyer.city}, {order.buyer.state}, CP {order.buyer.postalCode}
                        </p>
                        {order.buyer.references && (
                          <p className="mt-1 text-xs italic text-[#8B7D6B]">Ref: {order.buyer.references}</p>
                        )}
                      </div>

                      {/* Tracking */}
                      {order.tracking && (
                        <div className="flex items-center gap-2 rounded-xl bg-[#EEF2FF] px-3 py-2 border border-[#C7D2FE]">
                          <span className="text-sm">🚚</span>
                          <p className="text-xs font-extrabold text-[#4338CA]">Guía: <span className="font-mono">{order.tracking}</span></p>
                        </div>
                      )}

                      {/* Aviso webhook */}
                      {order.status === "paid" && !order.webhook_verified && (
                        <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2.5 text-xs text-[#92400E]">
                          ⏳ Esperando confirmación firmada de Mercado Pago antes de marcar como listo.
                        </div>
                      )}

                      {/* Acciones */}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          disabled={busy}
                          onClick={() => action({ action: "reconcile", id: order.id })}
                          className="flex items-center gap-1.5 rounded-xl border border-[#C49A5A]/40 bg-[#FFFBEB] px-3 py-2 text-xs font-bold text-[#92400E] transition-all hover:bg-[#FEF3C7] disabled:opacity-50 cursor-pointer"
                        >
                          🔍 Verificar con MP
                        </button>
                        {order.status === "pending" && (
                          <button
                            disabled={busy}
                            onClick={() => action({ action: "cancel", id: order.id })}
                            className="flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 transition-all hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                          >
                            ✕ Cancelar
                          </button>
                        )}
                        {order.fulfillment === "delivered" && (
                          <span className="flex items-center gap-1 rounded-xl bg-[#F0FDF4] border border-[#86EFAC] px-3 py-2 text-xs font-extrabold text-green-700">
                            ✓ Entregado
                          </span>
                        )}
                      </div>

                      {/* Marcar como enviado */}
                      {order.status === "paid" && order.webhook_verified && order.fulfillment === "preparing" && (
                        <form onSubmit={(e) => shipment(e, order)} className="space-y-2">
                          <input
                            name="tracking"
                            placeholder="Número de guía de envío"
                            required
                            maxLength={120}
                            className="w-full rounded-xl border border-[#DDD9D0] bg-[#F8F6F1] px-3 py-2 text-xs font-semibold text-[#26302B] placeholder:text-[#B0A99A] focus:outline-none focus:border-[#556B5D]"
                          />
                          <button
                            type="submit"
                            disabled={busy}
                            className="w-full rounded-xl bg-[#556B5D] py-2 text-xs font-extrabold text-white hover:bg-[#44564A] disabled:opacity-50 transition-all cursor-pointer"
                          >
                            🚚 Marcar como Enviado
                          </button>
                        </form>
                      )}

                      {/* Marcar como entregado */}
                      {order.fulfillment === "shipped" && order.status === "paid" && (
                        <button
                          disabled={busy}
                          onClick={() => action({ action: "fulfillment", id: order.id, tracking: order.tracking, fulfillment: "delivered" })}
                          className="w-full rounded-xl bg-[#3F7D58] py-2 text-xs font-extrabold text-white hover:bg-[#346648] disabled:opacity-50 transition-all cursor-pointer"
                        >
                          📦 Marcar como Entregado
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </main>
    </div>
  );
}
