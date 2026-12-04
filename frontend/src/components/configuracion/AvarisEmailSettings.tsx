"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui";

const endpoint = "/api/admin/checkout-avaris/email";
const input = "mt-2 min-h-11 w-full rounded-md border border-[#cdd4cb] bg-white px-3 text-sm focus:ring-2 focus:ring-[#486253]/30";

export function AvarisEmailSettings() {
  const [email, setEmail] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("No se pudo consultar el remitente.");
        const data = await response.json();
        if (!controller.signal.aborted) {
          setEmail(data.email);
          setLoaded(true);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setError("No se pudo consultar el remitente. Actualiza la página."); });
    return () => controller.abort();
  }, []);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: values.get("email"), appPassword: values.get("appPassword") }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo conectar el Gmail.");
      form.reset();
      setEmail(data.email);
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo conectar el Gmail.");
    } finally {
      setSaving(false);
    }
  }

  return <section id="correos" className="scroll-mt-6 space-y-4 rounded-xl border border-[#dedfd6] bg-white p-5 sm:p-7 xl:col-span-2">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h2 className="font-serif text-2xl text-[#26362e]">Correos de pedidos</h2>
        <p className="mt-2 text-sm text-[#535e55]" role="status">{loaded
          ? email ? `Envío automático activo desde ${email}.` : "Conecta un Gmail para enviar los avisos de compra y envío."
          : error ? "" : "Consultando el remitente…"}</p>
      </div>
      {loaded && <Button type="button" variant={email ? "outline" : "primary"} aria-expanded={editing} disabled={saving}
        onClick={() => { setEditing(!editing); setError(""); }}>{editing ? "Cerrar" : email ? "Cambiar Gmail" : "Conectar Gmail"}</Button>}
    </div>
    {editing && <form className="space-y-4 border-t border-[#dedfd6] pt-4" onSubmit={save}>
      <p className="text-sm text-[#535e55]">En la cuenta que enviará los correos, activa la verificación en dos pasos y crea una
        {" "}<a className="font-medium underline underline-offset-4" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">contraseña de aplicación</a> en Google.
      </p>
      <fieldset className="grid gap-4 md:grid-cols-2" disabled={saving}>
        <label className="text-sm font-medium">Correo de Gmail
          <input name="email" type="email" className={input} defaultValue={email ?? ""} autoComplete="email" required />
        </label>
        <label className="text-sm font-medium">Contraseña de aplicación de Google
          <input name="appPassword" type="password" className={input} autoComplete="new-password" maxLength={30} required />
        </label>
      </fieldset>
      <Button type="submit" loading={saving}>Verificar y activar correos</Button>
    </form>}
    {error && <p role="alert" className="text-sm text-[#843d32]">{error}</p>}
  </section>;
}
