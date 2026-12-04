"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import Link from "next/link";
import { checkoutStores, type CheckoutTarget } from "@/lib/mercado-pago/storefront";
import { AvarisEmailSettings } from "./AvarisEmailSettings";

type Setup = {
  installation: { shipping_cents: number; postal_codes?: string[]; accepting_orders: boolean; location_id?: string | null };
  locations?: { id: string; name: string }[];
  sellerId: string | null;
  canConnect: boolean;
  pilotOnly?: boolean;
  webhookUrl: string;
};

export function BetelPayments({ target = "test" }: { target?: CheckoutTarget }) {
  const store = checkoutStores[target];
  const live = target !== "test";
  const endpoint = store.adminApi;
  const environment = live ? "Producción" : "Prueba";
  const [setup, setSetup] = useState<Setup | null>(null);
  const [shipping, setShipping] = useState("150");
  const [codes, setCodes] = useState("97000");
  const [accepting, setAccepting] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState<"success" | "error">("success");
  const [busy, setBusy] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState("");
  const [connectNotice, setConnectNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch(endpoint + "?view=settings", { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error(res.status === 404 && live ? "La conexión para la tienda oficial aún está pendiente de habilitar en el servidor." : "No se pudo abrir la configuración. Verifica tu sesión.");
        const data: Setup = await res.json();
        if (controller.signal.aborted) return;
        setSetup(data);
        setShipping(String(data.installation.shipping_cents / 100));
        setCodes(data.installation.postal_codes?.join(", ") ?? "");
        setAccepting(data.installation.accepting_orders);
        setLocationId(data.installation.location_id || "");
      } catch (cause) { if (!controller.signal.aborted) { setMessage(cause instanceof Error ? cause.message : "No se pudo conectar."); setMessageType("error"); } }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, live]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settings",
          accepting,
          shippingCents: Math.round(Number(shipping) * 100),
          ...(live ? { locationId } : { postalCodes: codes.split(",").map((c) => c.trim()) }),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar.");
      setMessage("Configuración guardada.");
      setSetup((previous) => previous && { ...previous, installation: { ...previous.installation, accepting_orders: accepting } });
      setMessageType("success");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Error de conexión.");
      setMessageType("error");
    } finally {
      setBusy(false);
    }
  }

  async function connect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setConnecting(true); setConnectError(""); setConnectNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "connect", credentials: {
          accessToken: values.get("accessToken"), webhookSecret: values.get("webhookSecret"),
        } }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo guardar la conexión.");
      setSetup((previous) => previous && { ...previous, sellerId: data.sellerId });
      form.reset();
      setShowConnect(false);
      setConnectNotice("Cuenta verificada y conexión guardada.");
    } catch (cause) {
      setConnectError(cause instanceof Error ? cause.message : "No se pudo verificar la cuenta.");
    } finally { setConnecting(false); }
  }

  async function disconnect() {
    if (!window.confirm(`¿Desvincular Mercado Pago de ${store.name}? Se pausarán las compras de esta tienda.`)) return;
    setConnecting(true); setConnectError(""); setConnectNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "disconnect" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo desvincular la cuenta.");
      setSetup((previous) => previous && { ...previous, sellerId: null, installation: { ...previous.installation, accepting_orders: false } });
      setAccepting(false);
      setShowConnect(false);
      setConnectNotice("Mercado Pago quedó desvinculado de esta tienda.");
    } catch (cause) {
      setConnectError(cause instanceof Error ? cause.message : "No se pudo desvincular la cuenta.");
    } finally {
      setConnecting(false);
    }
  }

  if (!setup) return <p role={message ? "alert" : "status"} className="text-sm text-[#535e55]">{message || "Cargando configuración…"}</p>;

  const liveStatus = !setup.installation.accepting_orders
    ? "El cobro está pausado. Puedes seguir consultando tus pedidos."
    : setup.pilotOnly
      ? "Solo quienes tengan el enlace privado del piloto pueden comprar."
      : "El catálogo está habilitado para recibir nuevos pagos.";
  const input = "mt-2 min-h-11 w-full rounded-md border border-[#cdd4cb] bg-white px-3 text-sm focus:ring-2 focus:ring-[#486253]/30";
  return <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
    <section className="space-y-4 rounded-xl border border-[#dedfd6] bg-white p-5 sm:p-7 xl:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-2xl text-[#26362e]">Conexión con Mercado Pago</h2>
          <p className="mt-2 text-sm text-[#535e55]">{setup.sellerId ? `Vendedor verificado · ID ${setup.sellerId}` : `Conecta la cuenta de Mercado Pago en el entorno ${environment}.`}</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <Button type="button" variant={setup.sellerId ? "outline" : "primary"} aria-expanded={showConnect} disabled={connecting} onClick={() => {
          setShowConnect(!showConnect); setConnectError("");
        }}>{showConnect ? "Cerrar" : setup.sellerId ? "Actualizar conexión" : live ? "Conectar cuenta de producción" : "Conectar cuenta de prueba"}</Button>
        {setup.sellerId && <Button type="button" variant="outline" disabled={connecting || busy} onClick={() => void disconnect()}>Desvincular Mercado Pago</Button>}
        </div>
      </div>
      {connectNotice && <p role="status" className="text-sm text-[#364e40]">{connectNotice}</p>}
      {connectError && <p role="alert" className="text-sm text-[#843d32]">{connectError}</p>}
      {showConnect && <div className="space-y-4 border-t border-[#dedfd6] pt-4">
        <p className="text-sm text-[#535e55]">En <a className="font-medium underline underline-offset-4" href="https://www.mercadopago.com.mx/developers/panel/app" target="_blank" rel="noopener noreferrer">Mercado Pago Developers</a>, abre tu aplicación de Checkout Pro con Orders API y selecciona <strong>{environment}</strong>. Copia el Access Token de Credenciales y la firma secreta de Webhooks.</p>
        <div className="rounded-md bg-[#f6f5f0] p-3 text-sm text-[#535e55]">
          <p>En Webhooks de {live ? "producción" : "prueba"}, selecciona <strong>Order (Mercado Pago)</strong> y registra esta dirección.</p>
          <code className="mt-1 block break-all text-xs text-[#26362e]">{setup.webhookUrl}</code>
        </div>
        {setup.canConnect ? <form onSubmit={connect} className="space-y-4">
          <fieldset disabled={connecting} className="grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-medium">Access Token de {live ? "producción" : "prueba"}
              <input name="accessToken" type="password" autoComplete="off" maxLength={512} required className={input} />
            </label>
            <label className="block text-sm font-medium">Firma secreta de Webhooks
              <input name="webhookSecret" type="password" autoComplete="off" maxLength={64} required className={input} />
            </label>
          </fieldset>
          <Button type="submit" loading={connecting}>Verificar y guardar conexión</Button>
        </form> : <p className="text-sm text-[#535e55]">La captura de credenciales todavía debe habilitarse en el servidor.</p>}
      </div>}
    </section>
    {target === "avaris" && <AvarisEmailSettings />}
    <form onSubmit={save} className="space-y-6 rounded-xl border border-[#dedfd6] bg-white p-5 sm:p-7">
      <div className="border-b border-[#dedfd6] pb-4">
        <h2 className="font-serif text-2xl text-[#26362e]">Entrega y cobertura</h2>
        <p className="mt-2 text-sm text-[#535e55]">Estos valores se aplican a los nuevos pedidos{live ? " de la tienda oficial" : " de prueba"}.</p>
      </div>
      {live && <label className="block text-sm font-medium">Sucursal que prepara los pedidos
        <select value={locationId} onChange={(event) => setLocationId(event.target.value)} required className={input}>
          <option value="">Selecciona una sucursal</option>
          {setup.locations?.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
        </select>
      </label>}
      <label className="block text-sm font-medium">Costo de envío (MXN)
        <input type="number" min="0" max="1000" step="0.01" value={shipping} onChange={(event) => setShipping(event.target.value)} className={input} required />
        {live && <span className="mt-2 block text-sm font-normal text-[#535e55]">Tarifa por pedido para todo México.</span>}
      </label>
      {!live && <label className="block text-sm font-medium">Códigos postales con cobertura
        <input value={codes} onChange={(event) => setCodes(event.target.value)} autoComplete="off" className={input} required aria-describedby="test-postal-help" />
        <span id="test-postal-help" className="mt-2 block text-sm font-normal text-[#535e55]">Separa los códigos de cinco dígitos con comas.</span>
      </label>}
      <label className="flex items-start gap-3 border-y border-[#dedfd6] py-4 text-sm font-medium">
        <input type="checkbox" checked={accepting} onChange={(event) => setAccepting(event.target.checked)} className="mt-1 accent-[#486253]" />
        {live ? (setup.pilotOnly ? "Aceptar compras reales con el enlace piloto" : "Aceptar compras reales en el catálogo") : "Aceptar nuevos pedidos de prueba"}
      </label>
      <Button type="submit" loading={busy}>Guardar configuración</Button>
      {message && <p role={messageType === "error" ? "alert" : "status"} className={messageType === "error" ? "text-sm text-[#843d32]" : "text-sm text-[#364e40]"}>{message}</p>}
    </form>
    <section className="space-y-4 rounded-xl border border-[#dedfd6] bg-[#edf0e9] p-5 sm:p-6">
      <p className="text-sm font-medium text-[#535e55]">{live ? "Tienda oficial" : "Entorno de prueba"}</p>
      <h2 className="font-serif text-2xl text-[#26362e]">{live ? "Pedidos en línea" : "Pedidos de prueba"}</h2>
      <p className="text-sm text-[#535e55]">{live ? liveStatus : "Después de conectar y verificar los avisos, puedes comprobar un pedido con una tarjeta de prueba desde el catálogo."}</p>
      <nav aria-label="Accesos de la tienda" className="space-y-3 border-t border-[#d1d9ce] pt-4 text-sm font-medium">
        <Link className="block underline underline-offset-4" href={store.orders}>Pedidos y envíos</Link>
        <Link className="block underline underline-offset-4" href={"/catalogo/" + store.slug}>{live ? "Abrir catálogo oficial" : "Abrir catálogo de prueba"}</Link>
      </nav>
    </section>
  </div>;
}
