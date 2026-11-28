"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";

const endpoint = "/api/admin/mercado-pago";

type Connection = { sellerId: string; expired: boolean };

const resultMessages = new Map([
  ["connected", "La cuenta de prueba quedó conectada."],
  ["different_account", "Esta cuenta no coincide con la ya vinculada o pertenece a otra tienda de prueba."],
  ["expired", "La autorización venció o ya se utilizó. Inicia la conexión de nuevo."],
  ["cancelled", "Se canceló la autorización en Mercado Pago."],
  ["failed", "No se pudo conectar la cuenta de prueba. Vuelve a intentarlo."],
]);

export function MercadoPagoSandbox() {
  const [connection, setConnection] = useState<Connection | null | undefined>(undefined);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [creatingTest, setCreatingTest] = useState(false);
  const [testOrder, setTestOrder] = useState<{ id: string; checkoutUrl: string } | null>(null);
  const testAttempt = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const url = new URL(window.location.href);
    const callbackResult = url.searchParams.get("mp_sandbox") ?? "";
    async function loadConnection() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted || response.status === 404) return;
        setResult(callbackResult);
        if (callbackResult) {
          url.searchParams.delete("mp_sandbox");
          window.history.replaceState(window.history.state, "", url);
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setConnection(data.connection);
      } catch {
        if (!controller.signal.aborted) setError("No se pudo consultar la conexión de prueba.");
      }
    }
    void loadConnection();
    return () => controller.abort();
  }, []);

  async function connect() {
    setStarting(true);
    setResult("");
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST" });
      if (!response.ok) throw new Error();
      const { authorizationUrl } = await response.json();
      window.location.assign(authorizationUrl);
    } catch {
      setError("No se pudo abrir Mercado Pago. Intenta de nuevo.");
      setStarting(false);
    }
  }

  async function createTestOrder() {
    setCreatingTest(true);
    setError("");
    try {
      testAttempt.current ??= crypto.randomUUID();
      const response = await fetch(endpoint + "/test-order", {
        method: "POST",
        headers: { "Idempotency-Key": testAttempt.current },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo crear la orden de prueba.");
      setTestOrder(data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear la orden de prueba.");
    } finally {
      setCreatingTest(false);
    }
  }

  if (connection === undefined && !error) return null;

  return (
    <section id="mercado-pago" aria-labelledby="mercado-pago-title">
      <Card padding="md">
        <div className="space-y-3">
          <h2 id="mercado-pago-title" className="text-sm font-bold">Mercado Pago · Entorno de prueba</h2>
          {connection && (
            <p className="text-sm">
              Cuenta de prueba {connection.sellerId} · {connection.expired ? "Autorización vencida" : "Conectada"}
            </p>
          )}
          {resultMessages.has(result) && <p className="text-sm" role="status">{resultMessages.get(result)}</p>}
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
          {connection !== undefined && (
            <Button type="button" disabled={starting} onClick={connect}>
              {starting ? "Abriendo Mercado Pago…" : connection ? "Reconectar cuenta de prueba" : "Conectar cuenta de prueba"}
            </Button>
          )}
          {connection && !connection.expired && !testOrder && (
            <Button type="button" variant="outline" disabled={starting || creatingTest} onClick={createTestOrder}>
              {creatingTest ? "Creando orden…" : "Crear pago de prueba de $100 MXN"}
            </Button>
          )}
          {testOrder && (
            <p className="text-sm">
              <a className="font-medium underline" href={testOrder.checkoutUrl} target="_blank" rel="noopener noreferrer">
                Abrir el pago de prueba en Mercado Pago
              </a>
              <span className="block mt-1 break-all">Orden {testOrder.id}</span>
            </p>
          )}
        </div>
      </Card>
    </section>
  );
}
