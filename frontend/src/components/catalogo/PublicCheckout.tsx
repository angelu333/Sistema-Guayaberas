"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Button } from "@/components/ui";
import type { PublicCartItem } from "./PublicCartDrawer";

type Availability = { enabled: boolean; connected: boolean; shippingCents: number; postalCodes: string[] };
const amount = (cents: number) => (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const states = ["Aguascalientes", "Baja California", "Baja California Sur", "Campeche", "Chiapas", "Chihuahua", "Ciudad de México", "Coahuila", "Colima", "Durango", "Estado de México", "Guanajuato", "Guerrero", "Hidalgo", "Jalisco", "Michoacán", "Morelos", "Nayarit", "Nuevo León", "Oaxaca", "Puebla", "Querétaro", "Quintana Roo", "San Luis Potosí", "Sinaloa", "Sonora", "Tabasco", "Tamaulipas", "Tlaxcala", "Veracruz", "Yucatán", "Zacatecas"];
const fields = [
  ["name", "Nombre completo", "name", 120],
  ["email", "Correo electrónico", "email", 160],
  ["phone", "Teléfono", "tel", 20],
  ["postalCode", "Código postal", "postal-code", 5],
  ["state", "Estado", "address-level1", 80],
  ["city", "Municipio o alcaldía", "address-level2", 80],
  ["neighborhood", "Colonia", "address-level3", 100],
  ["street", "Calle", "address-line1", 120],
  ["exterior", "Número exterior", "off", 20],
  ["interior", "Número interior (opcional)", "off", 20],
  ["references", "Referencias (opcional)", "off", 250],
] as const;

function subscribeLastOrder(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readLastOrder() {
  try { return localStorage.getItem("betel-test-last-order") ?? ""; }
  catch { return ""; }
}

export function LastTestOrderLink({ tenantId }: { tenantId?: string }) {
  const link = useSyncExternalStore(subscribeLastOrder, readLastOrder, () => "");
  if (tenantId !== "11111111-1111-4111-8111-11111111be7e" ||
      !/^\/catalogo\/betel-pruebas\/pedido\/[a-f0-9-]{36}#[A-Za-z0-9_-]{43}$/.test(link)) return null;
  return <Link href={link} prefetch={false} className="block p-4 text-center text-sm text-[#556B5D] underline">
    Consultar mi último pedido de prueba
  </Link>;
}

export function PublicCheckout({ items, tenantId }: { items: PublicCartItem[]; tenantId?: string }) {
  const [available, setAvailable] = useState<Availability | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [postalCode, setPostalCode] = useState("");
  const [postalSuggestion, setPostalSuggestion] = useState<{ estado: string; municipio: string; asentamientos: { nombre: string }[] } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const purchase = useRef<{
    id: string; tenantId: string; buyer: Record<string, string>;
    expectedTotalCents: number;
    items: { variantId: string; quantity: number }[];
  } | null>(null);

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  useEffect(() => {
    if (!/^\d{5}$/.test(postalCode)) return;
    const controller = new AbortController();
    fetch(`https://postali.app/api/v1/mx/cp/${postalCode}`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setPostalSuggestion(data); })
      .catch(() => {});
    return () => controller.abort();
  }, [postalCode]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/test-checkout?tenantId=" + encodeURIComponent(tenantId ?? ""),
          { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!controller.signal.aborted) setAvailable(data.enabled ? data : null);
      } catch { /* Checkout remains hidden if this tenant is not configured. */ }
    }
    void load();
    return () => controller.abort();
  }, [tenantId]);

  async function pay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !tenantId || !available) return;
    const form = new FormData(event.currentTarget);
    purchase.current ??= {
      id: crypto.randomUUID(), tenantId,
      expectedTotalCents: items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0)
        + available.shippingCents,
      buyer: Object.fromEntries(fields.map(([name]) => [name, String(form.get(name) ?? "").trim()])),
      items: items.map((item) => ({ variantId: item.variantId, quantity: item.quantity })),
    };
    setBusy(true);
    setLocked(true);
    setError("");
    try {
      const response = await fetch("/api/test-checkout", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(purchase.current),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 400 || response.status === 409) {
          purchase.current = null;
          setLocked(false);
        }
        throw new Error(data.error || "No se pudo preparar el pago.");
      }
      const trackingPath = "/catalogo/betel-pruebas/pedido/" + data.id + "#" + data.token;
      try { localStorage.setItem("betel-test-last-order", trackingPath); }
      catch { /* Private browsing may disable storage. Payment can continue. */ }
      window.location.assign(data.checkoutUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Error de conexion. Reintenta este mismo pedido.");
    } finally { setBusy(false); }
  }

  if (!available) return null;
  const subtotal = items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
  const covered = available.postalCodes.includes(postalCode);
  return (
    <div className="space-y-3">
      <Button fullWidth type="button" onClick={() => setOpen(true)} disabled={!available.connected}>
        Comprar con tarjeta · Prueba
      </Button>
      {!available.connected && <p className="text-xs text-[#6B7A71]">Mercado Pago de prueba pendiente de conectar.</p>}
      {open && createPortal(
        <dialog ref={dialog} aria-labelledby="checkout-title"
          onCancel={(event) => {
            if (locked || busy) event.preventDefault();
            else setOpen(false);
          }}
          className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto bg-[#F8F6F1] p-4 text-[#26302B] backdrop:bg-black/60 sm:p-8">
          <form ref={formRef} onSubmit={pay} className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-[#e1e5de] bg-white p-6 shadow-xl sm:p-10">
            <div><p className="text-xs font-semibold uppercase tracking-widest text-[#718778]">Betel · Compra de prueba</p>
              <h2 id="checkout-title" className="mt-2 text-3xl font-bold">¿A dónde enviamos tu pedido?</h2>
              <p className="mt-2 text-sm text-[#6B7A71]">Completa tus datos para preparar la entrega.</p></div>
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              Compra ficticia. Usa los datos y tarjetas de prueba que recibiste.
            </p>
            <fieldset disabled={locked} className="grid gap-4 sm:grid-cols-2">
              {fields.map(([name, label, autoComplete, maxLength]) => (
                <label key={name} className="space-y-1.5 text-sm font-medium">
                  <span>{label}</span>
                  {name === "state" ? <select name={name} autoComplete={autoComplete} required defaultValue=""
                    className="w-full rounded-lg border border-[#DDD9D0] bg-white p-2.5">
                    <option value="" disabled>Selecciona tu estado</option>
                    {states.map((state) => <option key={state} value={state}>{state}</option>)}
                  </select> : <input name={name} autoComplete={autoComplete} maxLength={maxLength}
                    required={name !== "interior" && name !== "references"}
                    type={name === "email" ? "email" : name === "phone" ? "tel" : "text"}
                    pattern={name === "postalCode" ? "[0-9]{5}" : undefined}
                    minLength={name === "phone" ? 10 : undefined}
                    list={name === "neighborhood" ? "postal-neighborhoods" : undefined}
                    onChange={name === "postalCode" ? (event) => { setPostalSuggestion(null); setPostalCode(event.target.value); } : undefined}
                    className="w-full rounded-lg border border-[#DDD9D0] p-2.5 disabled:bg-gray-100" />}
                </label>
              ))}
              <datalist id="postal-neighborhoods">{postalSuggestion?.asentamientos?.map((item, index) => <option key={`${item.nombre}-${index}`} value={item.nombre} />)}</datalist>
              {postalSuggestion && <button type="button" className="text-left text-sm text-[#556B5D] underline sm:col-span-2" onClick={() => {
                const form = formRef.current;
                if (!form) return;
                const state = form.elements.namedItem("state") as HTMLSelectElement;
                const city = form.elements.namedItem("city") as HTMLInputElement;
                if (states.includes(postalSuggestion.estado)) state.value = postalSuggestion.estado;
                city.value = postalSuggestion.municipio;
              }}>Usar sugerencia: {postalSuggestion.municipio}, {postalSuggestion.estado}</button>}
              <label className="flex items-start gap-2 text-xs sm:col-span-2">
                <input type="checkbox" required className="mt-0.5" />
                Usaré datos ficticios para comprobar el pedido y la entrega de prueba.
              </label>
            </fieldset>
            <div className="space-y-1 rounded-xl bg-[#F8F6F1] p-4 text-sm">
              {items.map((item) => <p key={item.cartItemId}>{item.quantity} × {item.productName} · {item.colorName} · {item.sizeName}</p>)}
              <p>Productos {amount(subtotal)}</p>
              <p>Envío {amount(available.shippingCents)}</p>
              <p className="font-bold">Total estimado {amount(subtotal + available.shippingCents)} MXN</p>
              <p className="text-xs">El precio y la existencia se confirmarán antes de abrir el pago.</p>
            </div>
            {postalCode.length === 5 && !covered && <p role="alert" className="text-sm text-red-700">
              Sin cobertura para ese codigo. En esta prueba usa {available.postalCodes.join(", ")}.
            </p>}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex flex-wrap gap-3">
              <Button type="submit" loading={busy} disabled={!covered}>{locked ? "Reintentar el mismo pedido" : "Continuar a Mercado Pago"}</Button>
              <Button type="button" variant="outline" disabled={busy || locked} onClick={() => setOpen(false)}>Volver al carrito</Button>
            </div>
            {locked && <p className="text-xs">El intento conserva el mismo folio para evitar un segundo cobro.</p>}
          </form>
        </dialog>, document.body
      )}
    </div>
  );
}
