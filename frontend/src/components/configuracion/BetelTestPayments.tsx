"use client";

import { useEffect, useState } from "react";
import { Button, Card } from "@/components/ui";
import Link from "next/link";

type Setup = {
  installation: { shipping_cents: number; postal_codes: string[]; accepting_orders: boolean };
  sellerId: string | null;
};

export function BetelTestPayments() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [shipping, setShipping] = useState("150");
  const [codes, setCodes] = useState("97000");
  const [accepting, setAccepting] = useState(true);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState<"success" | "error">("success");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch("/api/admin/test-checkout", { cache: "no-store", signal: controller.signal });
        if (!res.ok) return;
        const data: Setup = await res.json();
        if (controller.signal.aborted) return;
        setSetup(data);
        setShipping(String(data.installation.shipping_cents / 100));
        setCodes(data.installation.postal_codes.join(", "));
        setAccepting(data.installation.accepting_orders);
      } catch { /* Solo visible para el administrador configurado. */ }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/test-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settings",
          accepting,
          shippingCents: Math.round(Number(shipping) * 100),
          postalCodes: codes.split(",").map((c) => c.trim()),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar.");
      setMessage("¡Configuración guardada correctamente!");
      setMessageType("success");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Error de conexión.");
      setMessageType("error");
    } finally {
      setBusy(false);
    }
  }

  if (!setup) return null;

  const isConnected = !!setup.sellerId;

  return (
    <div className="space-y-6" style={{ fontFamily: "'Outfit', sans-serif" }}>

      {/* Tarjeta: Estado de conexión con Mercado Pago */}
      <div className={`overflow-hidden rounded-3xl border ${isConnected ? "border-[#86EFAC] bg-gradient-to-br from-[#F0FDF4] to-[#ECFDF5]" : "border-[#FDE68A] bg-gradient-to-br from-[#FFFBEB] to-[#FEF9EE]"}`}>
        <div className="flex flex-wrap items-center gap-5 px-7 py-6 sm:px-10">
          {/* Ícono de MP */}
          <div className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-3xl ${isConnected ? "bg-[#15803D]/10" : "bg-[#92400E]/10"}`}>
            {isConnected ? "✅" : "🔗"}
          </div>
          <div className="flex-1 min-w-0">
            <p className={`text-[11px] font-extrabold uppercase tracking-[0.2em] ${isConnected ? "text-[#166534]" : "text-[#92400E]"}`}>
              Mercado Pago · {isConnected ? "Cuenta Conectada" : "Pendiente de Conectar"}
            </p>
            <h2 className="mt-0.5 text-xl font-extrabold text-[#26302B] sm:text-2xl">
              {isConnected ? "Vendedor de Prueba Verificado" : "Conecta tu Cuenta de Prueba"}
            </h2>
            {isConnected && (
              <p className="mt-1 font-mono text-sm text-[#15803D]">
                ID: {setup.sellerId}
              </p>
            )}
            {!isConnected && (
              <p className="mt-1 text-sm text-[#8B7D6B]">
                Vincula tu cuenta de Mercado Pago para empezar a recibir pagos en línea.
              </p>
            )}
          </div>
          {/* Badge de sandbox */}
          <div className="shrink-0 rounded-xl border border-[#E0D7F5] bg-[#F5F3FF] px-3 py-2 text-center">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#7C3AED]">🧪 Modo</p>
            <p className="text-xs font-extrabold text-[#7C3AED]">Sandbox</p>
          </div>
        </div>
      </div>

      {/* Formulario de configuración */}
      <Card padding="md">
        <form onSubmit={save} className="space-y-6">
          {/* Título de sección */}
          <div className="border-b border-[#E4DDD1] pb-4">
            <h3 className="text-base font-extrabold text-[#26302B] flex items-center gap-2">
              ⚙️ Configuración de Envíos y Pedidos
            </h3>
            <p className="mt-1 text-xs text-[#8B7D6B]">
              Define el costo de envío y las zonas de cobertura para los pedidos en línea.
            </p>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {/* Costo de envío */}
            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-[#6B7A71]">
                Costo de Envío (MXN)
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-extrabold text-[#C49A5A]">$</span>
                <input
                  type="number"
                  min="0"
                  max="1000"
                  step="0.01"
                  value={shipping}
                  onChange={(e) => setShipping(e.target.value)}
                  required
                  className="w-full rounded-xl border border-[#DDD9D0] bg-[#FAFAF8] py-2.5 pl-8 pr-4 text-sm font-semibold text-[#26302B] transition-colors focus:border-[#556B5D] focus:outline-none focus:ring-2 focus:ring-[#556B5D]/20"
                />
              </div>
              <p className="text-[11px] text-[#8B7D6B]">Cobro adicional por entrega a domicilio.</p>
            </div>

            {/* Códigos postales */}
            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold uppercase tracking-wider text-[#6B7A71]">
                Códigos Postales de Cobertura
              </label>
              <input
                value={codes}
                onChange={(e) => setCodes(e.target.value)}
                required
                placeholder="97000, 97100, 97200"
                className="w-full rounded-xl border border-[#DDD9D0] bg-[#FAFAF8] px-4 py-2.5 text-sm font-semibold text-[#26302B] transition-colors focus:border-[#556B5D] focus:outline-none focus:ring-2 focus:ring-[#556B5D]/20"
              />
              <p className="text-[11px] text-[#8B7D6B]">Separados por coma. Solo para zonas de entrega activas.</p>
            </div>
          </div>

          {/* Toggle: Aceptar pedidos */}
          <div
            className={`flex items-start gap-4 rounded-2xl border p-4 cursor-pointer transition-all ${accepting ? "border-[#86EFAC] bg-[#F0FDF4]" : "border-[#E4DDD1] bg-[#F8F6F1]"}`}
            onClick={() => setAccepting((v) => !v)}
          >
            <div className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border-2 transition-all ${accepting ? "border-[#15803D] bg-[#15803D]" : "border-[#DDD9D0] bg-[#DDD9D0]"}`}>
              <span className={`block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${accepting ? "translate-x-4" : "translate-x-0.5"}`} />
            </div>
            <div>
              <p className={`text-sm font-extrabold ${accepting ? "text-[#166534]" : "text-[#26302B]"}`}>
                {accepting ? "Aceptando Pedidos en Línea" : "Pedidos en Línea Pausados"}
              </p>
              <p className="mt-0.5 text-xs text-[#8B7D6B]">
                {accepting
                  ? "Los clientes pueden completar compras desde el catálogo digital."
                  : "El botón de pago no estará visible para los clientes."}
              </p>
            </div>
          </div>
          {/* Input oculto para el toggle (compatibilidad con formulario) */}
          <input type="hidden" name="accepting" value={String(accepting)} />

          {/* Mensaje de respuesta */}
          {message && (
            <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold ${messageType === "success" ? "border-[#86EFAC] bg-[#F0FDF4] text-[#166534]" : "border-red-200 bg-red-50 text-red-700"}`}>
              <span>{messageType === "success" ? "✅" : "⚠️"}</span>
              {message}
            </div>
          )}

          {/* Botones de acción */}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={busy}
              className="flex items-center gap-2 rounded-xl bg-[#26302B] px-6 py-2.5 text-sm font-extrabold text-white shadow-sm transition-all hover:bg-[#3A4A40] disabled:opacity-50 cursor-pointer"
            >
              {busy ? "Guardando…" : "💾 Guardar Configuración"}
            </button>
            <Link
              href="/pedidos-prueba"
              className="flex items-center gap-1.5 rounded-xl border border-[#DDD9D0] bg-white px-4 py-2.5 text-sm font-bold text-[#556B5D] transition-all hover:border-[#556B5D] hover:bg-[#F0F4F1]"
            >
              📦 Ver Pedidos en Línea
            </Link>
            <Link
              href="/catalogo/betel-pruebas"
              target="_blank"
              className="flex items-center gap-1.5 rounded-xl border border-[#DDD9D0] bg-white px-4 py-2.5 text-sm font-bold text-[#556B5D] transition-all hover:border-[#C49A5A] hover:bg-[#FFFBEB]"
            >
              🛍️ Abrir Catálogo ↗
            </Link>
          </div>
        </form>
      </Card>

      {/* Instrucciones */}
      <Card padding="md">
        <div className="space-y-4">
          <h3 className="text-sm font-extrabold text-[#26302B] flex items-center gap-2">
            💡 ¿Cómo conectar una cuenta real de Mercado Pago?
          </h3>
          <div className="space-y-3">
            {[
              { n: "1", text: "Entra a tu cuenta en", link: "https://www.mercadopago.com.mx/developers", linkText: "Mercado Pago Developers" },
              { n: "2", text: "Crea una nueva aplicación o usa una existente" },
              { n: "3", text: "Copia tu Access Token de Producción y pégalo en la sección de configuración" },
              { n: "4", text: "Activa el switch de pedidos y tus clientes podrán pagar con tarjeta desde el catálogo" },
            ].map((step) => (
              <div key={step.n} className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#26302B] text-[11px] font-extrabold text-[#C49A5A]">
                  {step.n}
                </span>
                <p className="text-xs text-[#6B7A71] leading-relaxed">
                  {step.text}{" "}
                  {step.link && (
                    <a href={step.link} target="_blank" rel="noopener noreferrer"
                      className="font-bold text-[#556B5D] underline underline-offset-2 hover:text-[#26302B]">
                      {step.linkText}
                    </a>
                  )}
                </p>
              </div>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}
