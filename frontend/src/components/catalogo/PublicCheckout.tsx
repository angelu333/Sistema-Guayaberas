"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowLeft, ArrowRight, LockKeyhole, Shirt } from "lucide-react";
import { Button } from "@/components/ui";
import { checkoutStores, checkoutTargetForTenant } from "@/lib/mercado-pago/storefront";
import type { PublicCartItem } from "./PublicCartDrawer";

type Availability = { enabled: boolean; connected: boolean; shippingCents: number; postalCodes?: string[] };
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
const control = "mt-1.5 block min-h-11 w-full rounded-md border border-[#d6d9d2] bg-white px-3 py-2 text-base font-normal text-[#26362e] outline-none focus:border-[#486253] focus:ring-2 focus:ring-[#486253]/20 disabled:bg-[#f3f3ef] sm:text-sm";

function subscribeLastOrder(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readLastOrder(storageKey?: string) {
  if (!storageKey) return "";
  try { return localStorage.getItem(storageKey) ?? ""; }
  catch { return ""; }
}

const pilotKeysWithoutStorage = new Map<string, string>();

function readPilotKey(storageKey: string) {
  const key = window.location.hash.match(/^#compra-piloto=([A-Za-z0-9_-]{43})$/)?.[1];
  if (key) {
    try { sessionStorage.setItem(storageKey, key); }
    catch { pilotKeysWithoutStorage.set(storageKey, key); }
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    return key;
  }
  const fallback = pilotKeysWithoutStorage.get(storageKey) ?? null;
  try { return sessionStorage.getItem(storageKey) ?? fallback; }
  catch { return fallback; }
}

export function useCheckoutPilot(slug: string) {
  useEffect(() => {
    const store = [checkoutStores.avaris, checkoutStores.live].find((entry) => entry.slug === slug);
    if (store) readPilotKey(store.pilotStorageKey);
  }, [slug]);
}

export function LastOrderLink({ tenantId }: { tenantId?: string }) {
  const target = checkoutTargetForTenant(tenantId);
  const store = target ? checkoutStores[target] : null;
  const link = useSyncExternalStore(subscribeLastOrder, () => readLastOrder(store?.lastOrderKey), () => "");
  const path = link.match(/^\/catalogo\/([a-z0-9-]+)\/pedido\/[a-f0-9-]{36}#[A-Za-z0-9_-]{43}$/);
  if (!store || path?.[1] !== store.slug) return null;
  return <Link href={link} prefetch={false} className="block p-4 text-center text-sm text-[#556B5D] underline">
    {target === "test" ? "Consultar mi último pedido de prueba" : "Consultar mi último pedido"}
  </Link>;
}

export function PublicCheckout({ items, tenantId, direct, blockedReason }: {
  items: PublicCartItem[]; tenantId?: string; direct?: boolean; blockedReason?: string;
}) {
  const target = checkoutTargetForTenant(tenantId);
  const store = target ? checkoutStores[target] : null;
  const live = target !== "test";
  const [available, setAvailable] = useState<Availability | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);
  const [postalCode, setPostalCode] = useState("");
  const [postalSuggestion, setPostalSuggestion] = useState<{ estado: string; municipio: string; asentamientos: { nombre: string }[] } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const pilotKey = useRef<string | null>(null);
  const purchase = useRef<{
    id: string; tenantId: string; buyer: Record<string, string>;
    expectedTotalCents: number;
    items: { variantId: string; quantity: number }[];
  } | null>(null);

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  useEffect(() => {
    if (!available || !/^\d{5}$/.test(postalCode) || (!live && !available.postalCodes?.includes(postalCode))) return;
    const controller = new AbortController();
    fetch(`https://postali.app/api/v1/mx/cp/${postalCode}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]), credentials: "omit", referrerPolicy: "no-referrer" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!controller.signal.aborted && data?.cp === postalCode && typeof data.estado === "string" && typeof data.municipio === "string" && Array.isArray(data.asentamientos)) {
          setPostalSuggestion({ estado: data.estado, municipio: data.municipio, asentamientos: data.asentamientos.filter((item: { nombre?: string } | null) => typeof item?.nombre === "string") });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [postalCode, available, live]);

  useEffect(() => {
    if (!store) return;
    const controller = new AbortController();
    if (live) pilotKey.current = readPilotKey(store.pilotStorageKey) ?? pilotKey.current;
    const { api, tenantId: checkoutTenant } = store;
    async function load() {
      try {
        const response = await fetch(api + "?tenantId=" + encodeURIComponent(checkoutTenant),
          { cache: "no-store", signal: controller.signal,
            headers: pilotKey.current ? { "X-Betel-Pilot-Key": pilotKey.current } : {} });
        const data = await response.json();
        if (!controller.signal.aborted) setAvailable(data.enabled ? data : null);
      } catch { /* Checkout remains hidden if this tenant is not configured. */ }
    }
    void load();
    return () => controller.abort();
  }, [store, live]);

  async function pay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !store || !available) return;
    const form = new FormData(event.currentTarget);
    purchase.current ??= {
      id: crypto.randomUUID(), tenantId: store.tenantId,
      expectedTotalCents: items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0)
        + available.shippingCents,
      buyer: Object.fromEntries(fields.map(([name]) => [name, String(form.get(name) ?? "").trim()])),
      items: items.map((item) => ({ variantId: item.variantId, quantity: item.quantity })),
    };
    setBusy(true);
    setLocked(true);
    setError("");
    try {
      const response = await fetch(store.api, {
        method: "POST", headers: { "Content-Type": "application/json",
          ...(pilotKey.current ? { "X-Betel-Pilot-Key": pilotKey.current } : {}) }, body: JSON.stringify(purchase.current),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 400 || response.status === 409) {
          purchase.current = null;
          setLocked(false);
        }
        throw new Error(data.error || "No se pudo preparar el pago.");
      }
      const trackingPath = "/catalogo/" + store.slug + "/pedido/" + data.id + "#" + data.token;
      try { localStorage.setItem(store.lastOrderKey, trackingPath); }
      catch { /* Private browsing may disable storage. Payment can continue. */ }
      window.location.assign(data.checkoutUrl || trackingPath);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Error de conexion. Reintenta este mismo pedido.");
    } finally { setBusy(false); }
  }

  if (!available || (direct && !available.connected)) return null;
  const subtotal = items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
  const covered = /^\d{5}$/.test(postalCode) && (live || available.postalCodes?.includes(postalCode));
  function close() { setOpen(false); setPostalCode(""); setPostalSuggestion(null); setError(""); }
  return (
    <div className="space-y-3">
      <Button fullWidth type="button" onClick={() => setOpen(true)}
        disabled={!available.connected || (direct && (!items.length || !!blockedReason))}>
        {direct ? "Comprar ahora" : live ? "Comprar con tarjeta" : "Comprar con tarjeta · Prueba"}
      </Button>
      {direct && blockedReason && <p className="text-xs text-[#535e55]" role="status">{blockedReason}</p>}
      {!available.connected && <p className="text-xs text-[#6B7A71]">{live ? "El pago con tarjeta no está disponible en este momento." : "Mercado Pago de prueba pendiente de conectar."}</p>}
      {open && createPortal(
        <dialog ref={dialog} aria-labelledby="checkout-title"
          onCancel={(event) => {
            if (locked || busy) event.preventDefault();
            else close();
          }}
          className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto bg-[#f6f5f0] text-[#26362e]">
          <div className="border-b border-[#dedfd6] bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-9">
            <button type="button" disabled={locked || busy} onClick={close} className="inline-flex items-center gap-2 text-sm font-medium disabled:opacity-50"><ArrowLeft size={16} /> {direct ? "Volver al producto" : "Volver al carrito"}</button>
            <span className="text-sm text-[#535e55]">{live ? "Compra en línea" : "Compra de prueba"}</span>
          </div></div>
          <form ref={formRef} onSubmit={pay} className="mx-auto max-w-6xl px-5 py-8 sm:px-9 sm:py-12">
            <h2 id="checkout-title" className="font-serif text-4xl tracking-tight sm:text-5xl">Datos de envío</h2>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-[#535e55]">{live ? "Indica dónde entregaremos tu pedido en México. Después podrás pagar en Mercado Pago." : "Usa datos ficticios. Después de revisar tu pedido, podrás pagar con una tarjeta de prueba en Mercado Pago."}</p>
            <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="space-y-6 rounded-xl border border-[#dedfd6] bg-white p-5 sm:p-7">
            {[{ title: "Contacto", entries: fields.slice(0, 3) }, { title: "Dirección de entrega", entries: fields.slice(3) }].map(({ title, entries }) => (
            <fieldset key={title} disabled={locked} className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-3 w-full border-b border-[#eeeee8] pb-3 text-lg font-semibold">{title}</legend>
              {entries.map(([name, label, autoComplete, maxLength]) => (
                <label key={name} className="space-y-1.5 text-sm font-medium">
                  <span>{label}</span>
                  {name === "state" ? <select name={name} autoComplete={autoComplete} required defaultValue=""
                    className={control}>
                    <option value="" disabled>Selecciona tu estado</option>
                    {states.map((state) => <option key={state} value={state}>{state}</option>)}
                  </select> : <input name={name} autoComplete={autoComplete} maxLength={maxLength}
                    required={name !== "interior" && name !== "references"}
                    type={name === "email" ? "email" : name === "phone" ? "tel" : "text"}
                    pattern={name === "postalCode" ? "[0-9]{5}" : undefined}
                    inputMode={name === "postalCode" ? "numeric" : undefined}
                    minLength={name === "phone" ? 10 : undefined}
                    list={name === "neighborhood" ? "postal-neighborhoods" : undefined}
                    onChange={name === "postalCode" ? (event) => { const value = event.target.value.replace(/\D/g, ""); event.target.value = value; setPostalSuggestion(null); setPostalCode(value); } : undefined}
                    className={control} />}
                  {name === "postalCode" && postalSuggestion && <button type="button" className="block text-left text-sm font-medium text-[#3e5748] underline underline-offset-2" onClick={() => {
                    const form = formRef.current;
                    if (!form) return;
                    const state = form.elements.namedItem("state") as HTMLSelectElement;
                    const city = form.elements.namedItem("city") as HTMLInputElement;
                    if (states.includes(postalSuggestion.estado)) state.value = postalSuggestion.estado;
                    city.value = postalSuggestion.municipio;
                  }}>Usar {postalSuggestion.municipio}, {postalSuggestion.estado}</button>}
                </label>
              ))}
            </fieldset>
            ))}
            <datalist id="postal-neighborhoods">{[...new Set(postalSuggestion?.asentamientos.map((item) => item.nombre))].map((name) => <option key={name} value={name} />)}</datalist>
            {!live && <label className="flex items-start gap-3 text-sm text-[#535e55]"><input type="checkbox" required disabled={locked} className="mt-1 accent-[#486253]" /> Confirmo que usaré datos ficticios.</label>}
            </div>
            <aside className="space-y-4 rounded-xl border border-[#dedfd6] bg-white p-5 lg:sticky lg:top-6 sm:p-6">
              <h3 className="font-serif text-2xl">Tu pedido</h3>
              <ul className="divide-y divide-[#eeeee8]">{items.map((item) => <li key={item.cartItemId} className="flex items-center gap-3 py-3">
                <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-md bg-[#eeeee8] text-[#535e55]">
                  {item.imageUrl ? <ItemPhoto src={item.imageUrl} /> : <Shirt size={20} aria-hidden="true" />}
                </span><div className="min-w-0 text-sm"><p className="font-medium">{item.productName}</p><p className="text-[#535e55]">{item.colorName} · {item.sizeName} · Cant. {item.quantity}</p></div>
              </li>)}</ul>
              <dl className="space-y-2 border-t border-[#eeeee8] pt-4 text-sm">
                <div className="flex justify-between"><dt>Subtotal</dt><dd>{amount(subtotal)}</dd></div>
                <div className="flex justify-between"><dt>Envío</dt><dd>{amount(available.shippingCents)}</dd></div>
                <div className="flex justify-between border-t border-[#eeeee8] pt-3 text-base font-semibold"><dt>Total estimado</dt><dd>{amount(subtotal + available.shippingCents)}</dd></div>
              </dl>
            {!live && postalCode.length === 5 && !covered && <p role="alert" className="text-sm text-red-700">
              Sin cobertura para ese código. En esta prueba usa {available.postalCodes?.join(", ")}.
            </p>}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <Button fullWidth type="submit" loading={busy} disabled={!covered}>{locked ? "Reintentar el mismo pedido" : "Continuar a Mercado Pago"}<ArrowRight size={16} /></Button>
            <p className="flex items-center gap-2 text-xs text-[#535e55]"><LockKeyhole size={14} /> Los datos de tarjeta se ingresan en Mercado Pago.</p>
            {locked && <p className="text-xs">El intento conserva el mismo folio para evitar un segundo cobro.</p>}
            </aside></div>
          </form>
        </dialog>, document.body
      )}
    </div>
  );
}

export function ItemPhoto({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Shirt size={20} aria-hidden="true" />;
  // Product photos are already sized by the catalog's storage provider.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-full w-full object-cover" />;
}
