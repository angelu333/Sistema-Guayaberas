"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";

const statuses: Record<string, string> = {
  pending: "Verificando tu pago…",
  paid: "¡Pago confirmado!",
  rejected: "Pago rechazado",
  cancelled: "Pago cancelado o vencido",
  refunded: "Pago reembolsado",
  partially_refunded: "Reembolso parcial",
  review: "El pedido necesita revisión de la tienda",
};

type Order = {
  id: string; status: string; totalCents: number; fulfillment: string; tracking: string; verifying: boolean;
  buyer: { name: string; street: string; exterior: string; interior: string; neighborhood: string; city: string; state: string; postalCode: string };
  items: { title: string; quantity: number; variantId: string }[];
};

function orderToken() {
  const hash = window.location.hash.slice(1);
  return hash.match(/^([A-Za-z0-9_-]{43})(?:[?&].*)?$/)?.[1] ?? "";
}

const PLACEHOLDER_IMG = "https://images.unsplash.com/photo-1598032895397-b9472444bf93?w=400&q=80";

export default function TestOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [images, setImages] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/public-catalog?slug=betel-pruebas", { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        const pics: Record<string, string> = {};
        for (const v of data.catalog || []) {
          const url = v.images?.[0]?.url || v.product?.images?.[0]?.url || v.product?.imageUrl;
          if (typeof url === "string" && /^https:\/\//.test(url)) pics[v.id] = url;
        }
        setImages(pics);
      }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const token = orderToken();
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch("/api/test-checkout/order/" + id, {
          method: "POST", headers: { "X-Order-Token": token }, cache: "no-store", signal: controller.signal,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "No se encontró el pedido.");
        if (!controller.signal.aborted) { setOrder(data); setError(""); }
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "No se pudo verificar el pago.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    void load();
    const timer = window.setInterval(load, 15000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [id]);

  async function refresh() {
    const token = orderToken();
    setBusy(true);
    try {
      const res = await fetch("/api/test-checkout/order/" + id, { method: "POST", headers: { "X-Order-Token": token } });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo consultar el pedido.");
      setOrder(data); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Error de conexión."); }
    finally { setBusy(false); }
  }

  const isPaid = order?.status === "paid";
  const isError = order?.status === "rejected" || order?.status === "cancelled";

  return (
    <main
      className="min-h-screen px-4 py-12 sm:py-20"
      style={{ fontFamily: "'Outfit', sans-serif", background: "linear-gradient(135deg, #F8F6F1 0%, #EDE7DA 100%)" }}
    >
      <div className="mx-auto max-w-xl overflow-hidden rounded-3xl bg-white shadow-2xl border border-[#E4DDD1]">

        {/* ── Cabecera ── */}
        <div
          className="relative overflow-hidden px-8 py-10 sm:px-12"
          style={{
            background: isPaid
              ? "linear-gradient(135deg, #1E3A2B 0%, #2D6040 100%)"
              : isError
              ? "linear-gradient(135deg, #5C1A1A 0%, #8B3030 100%)"
              : "linear-gradient(135deg, #26302B 0%, #3D5247 100%)",
          }}
        >
          <div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-white/5" />
          <div className="absolute -bottom-12 -left-12 h-40 w-40 rounded-full bg-white/5" />
          <div className="relative z-10">
            <div
              className="mb-5 inline-flex h-16 w-16 items-center justify-center rounded-2xl text-2xl font-extrabold"
              style={{ background: isPaid ? "rgba(196,154,90,0.25)" : "rgba(255,255,255,0.12)", color: isPaid ? "#E8C07A" : "#fff" }}
            >
              {isPaid ? "✓" : isError ? "✕" : "⟳"}
            </div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.25em] text-white/50">
              BETEL · COMPRA EN LÍNEA
            </p>
            <h1 className="mt-2 text-2xl font-extrabold leading-tight text-white sm:text-3xl">
              {isPaid
                ? `¡Gracias, ${order!.buyer.name.split(" ")[0]}!`
                : order
                ? statuses[order.status] ?? "Estado en revisión"
                : "Consultando pedido…"}
            </h1>
            <p className="mt-2 text-sm text-white/65">
              {isPaid
                ? "Tu pago está confirmado. Estamos preparando tu pedido con mucho cuidado."
                : "Consulta el estado de tu pedido en esta página."}
            </p>
            {isPaid && (
              <div className="mt-5 inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold"
                style={{ background: "rgba(196,154,90,0.2)", color: "#E8C07A" }}>
                <span className="h-2 w-2 rounded-full bg-[#C49A5A] animate-pulse" />
                Pago verificado · Mercado Pago
              </div>
            )}
          </div>
        </div>

        {/* ── Cuerpo ── */}
        <div className="space-y-5 p-7 sm:p-10">

          {/* Folio */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#F8F6F1] px-4 py-3 border border-[#EDE7DA]">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#8B7D6B]">📋 Folio del Pedido</span>
            <span className="ml-auto font-mono text-[11px] text-[#556B5D] break-all">{id}</span>
          </div>

          {order && (
            <>
              {/* Productos */}
              <div className="overflow-hidden rounded-2xl border border-[#E4DDD1]">
                <div className="border-b border-[#E4DDD1] bg-[#F8F6F1] px-5 py-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#8B7D6B]">🛍️ Tu Pedido</p>
                </div>
                <div className="divide-y divide-[#F0EDE8]">
                  {order.items.map((item, i) => (
                    <div key={i} className="flex items-center gap-4 p-4">
                      <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-[#E4DDD1] bg-[#F5EFE3]">
                        <img
                          src={images[item.variantId] || PLACEHOLDER_IMG}
                          alt={item.title}
                          className="h-full w-full object-cover object-top"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-extrabold text-[#26302B] leading-snug">{item.title}</p>
                        <p className="mt-0.5 text-xs text-[#8B7D6B] font-medium">{item.quantity} pieza{item.quantity > 1 ? "s" : ""}</p>
                      </div>
                      <span className="shrink-0 rounded-lg bg-[#EBF0EC] px-2.5 py-1 text-xs font-extrabold text-[#3F7D58]">
                        ×{item.quantity}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="border-t border-[#E4DDD1] bg-[#F8F6F1] px-5 py-4 flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#6B7A71]">Total pagado</span>
                  <span className="text-2xl font-extrabold text-[#26302B]">
                    {(order.totalCents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" })}
                    <span className="ml-1 text-sm font-normal text-[#8B7D6B]">MXN</span>
                  </span>
                </div>
              </div>

              {/* Dirección de envío */}
              <div className="overflow-hidden rounded-2xl border border-[#E4DDD1]">
                <div className="border-b border-[#E4DDD1] bg-[#F8F6F1] px-5 py-3 flex items-center gap-2">
                  <span className="text-sm">📍</span>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#8B7D6B]">Dirección de Envío</p>
                </div>
                <div className="p-5">
                  <p className="font-extrabold text-[#26302B] text-base">{order.buyer.name}</p>
                  <p className="mt-1.5 text-sm text-[#6B7A71] leading-relaxed">
                    {order.buyer.street} {order.buyer.exterior}
                    {order.buyer.interior ? ` Int. ${order.buyer.interior}` : ""}<br />
                    {order.buyer.neighborhood && <>{order.buyer.neighborhood}, </>}
                    {order.buyer.city}, {order.buyer.state}<br />
                    CP {order.buyer.postalCode}
                  </p>
                </div>
              </div>

              {/* Estado de fulfillment */}
              <div className={`flex items-start gap-4 rounded-2xl p-4 border ${
                order.fulfillment === "delivered"
                  ? "bg-[#EBF5F0] border-[#A7D7B9]"
                  : order.fulfillment === "shipped"
                  ? "bg-[#EEF2FF] border-[#C7D2FE]"
                  : "bg-[#FFFBEB] border-[#FDE68A]"
              }`}>
                <span className="text-3xl shrink-0">
                  {order.fulfillment === "delivered" ? "📦" : order.fulfillment === "shipped" ? "🚚" : "🧵"}
                </span>
                <div>
                  <p className="font-extrabold text-sm text-[#26302B]">
                    {order.fulfillment === "delivered"
                      ? "¡Pedido entregado!"
                      : order.fulfillment === "shipped"
                      ? "Tu pedido va en camino"
                      : "Preparando tu pedido"}
                  </p>
                  <p className="mt-0.5 text-xs text-[#6B7A71]">
                    {order.fulfillment === "delivered"
                      ? "Tu guayabera ya llegó a su destino."
                      : order.fulfillment === "shipped"
                      ? "Tu paquete está en tránsito."
                      : "Estamos bordando y alistando tu pedido con mucho cuidado."}
                  </p>
                  {order.tracking && (
                    <p className="mt-1.5 text-xs font-extrabold text-[#556B5D]">
                      Guía: <span className="font-mono">{order.tracking}</span>
                    </p>
                  )}
                  {order.verifying && (
                    <p className="mt-1 text-xs text-[#8B7D6B]">
                      La confirmación está tardando. Conserva este enlace y vuelve a consultar.
                    </p>
                  )}
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <span className="text-lg">⚠️</span>
              <span>{error}</span>
            </div>
          )}

          {/* Botones */}
          <div className="space-y-3 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={refresh}
              className="w-full rounded-2xl bg-[#26302B] py-4 text-sm font-extrabold text-white transition-all hover:bg-[#3A4A40] active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {busy ? "Consultando…" : "🔄  Consultar estado del pago"}
            </button>
            <Link
              href="/catalogo/betel-pruebas"
              className="block w-full rounded-2xl border border-[#E4DDD1] py-3.5 text-center text-sm font-bold text-[#556B5D] transition-all hover:bg-[#F8F6F1] hover:border-[#C49A5A]"
            >
              ← Volver al Catálogo
            </Link>
          </div>

          <p className="text-center text-xs text-[#B0A99A]">
            🔒 Enlace privado — guárdalo para rastrear tu pedido
          </p>
        </div>
      </div>
    </main>
  );
}
