"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LegalPageShell } from "@/components/legal/LegalPageShell";
import { publicCatalogService, type PublicTenantInfo } from "@/services/public-catalog.service";
import { PLATFORM_LEGAL } from "@/lib/legal/platform-legal";

interface StoreLegalViewProps {
  slug: string;
  docType: "privacy" | "terms";
}

export function StoreLegalView({ slug, docType }: StoreLegalViewProps) {
  const [tenant, setTenant] = useState<PublicTenantInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function loadTenant() {
      try {
        const res = await fetch(`/api/public-catalog?slug=${encodeURIComponent(slug)}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          if (active && data?.tenant) {
            setTenant(data.tenant);
            setLoading(false);
            return;
          }
        }
      } catch {
        // Fallback al cliente directo
      }

      try {
        const fallback = await publicCatalogService.getPublicTenantBySlug(slug);
        if (active) setTenant(fallback);
      } finally {
        if (active) setLoading(false);
      }
    }

    loadTenant();
    return () => {
      active = false;
    };
  }, [slug]);

  const storeName = tenant?.name || "Esta tienda";
  const contactPhone = tenant?.whatsapp || tenant?.phone;
  const contactEmail = tenant?.email;
  const storeAddress = tenant?.address;
  const storeRfc = tenant?.rfc;
  const catalogHref = `/catalogo/${encodeURIComponent(slug)}`;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF7F2]">
        <div className="w-8 h-8 border-3 border-[#C49A5A] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (docType === "privacy") {
    return (
      <LegalPageShell
        badge="Catálogo Digital"
        title={`Aviso de Privacidad — ${storeName}`}
        subtitle={`Información sobre el uso de datos personales y cookies en el catálogo digital de ${storeName}.`}
        lastUpdated={PLATFORM_LEGAL.lastUpdated}
        backHref={catalogHref}
        backLabel="Volver al catálogo"
        footerNote={`© ${new Date().getFullYear()} ${storeName} · Catálogo Digital`}
      >
        <section className="space-y-2">
          <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
            1. Responsable del tratamiento de tus datos
          </h2>
          <p>
            <strong>{storeName}</strong>
            {storeRfc ? ` (RFC: ${storeRfc})` : ""}
            {storeAddress ? `, con domicilio en ${storeAddress},` : ""} es responsable del uso y
            protección de los datos personales que proporciones al solicitar cotizaciones,
            realizar pedidos o comunicarte a través de este catálogo digital.
          </p>
          {(contactEmail || contactPhone) && (
            <p className="text-[#4B5851]">
              Medios de contacto de la tienda:{" "}
              {contactEmail && (
                <span>
                  correo{" "}
                  <a href={`mailto:${contactEmail}`} className="text-[#556B5D] font-semibold underline">
                    {contactEmail}
                  </a>
                </span>
              )}
              {contactEmail && contactPhone ? " · " : ""}
              {contactPhone && <span>teléfono / WhatsApp {contactPhone}</span>}.
            </p>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
            2. Datos que podemos recabar
          </h2>
          <ul className="list-disc pl-5 space-y-1 text-[#4B5851]">
            <li>Nombre, teléfono o WhatsApp y correo electrónico cuando envías un pedido o cotización.</li>
            <li>Dirección y referencias de entrega cuando solicitas envío a domicilio.</li>
            <li>Preferencias de prendas (modelo, talla, color, manga y cantidad) seleccionadas en tu lista de pedido.</li>
          </ul>
          <p>
            Los pagos en línea, cuando estén habilitados en la tienda, se procesan mediante pasarelas
            certificadas externas; la tienda no almacena números completos de tarjeta ni códigos de seguridad.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
            3. Para qué usamos tus datos
          </h2>
          <ul className="list-disc pl-5 space-y-1 text-[#4B5851]">
            <li>Confirmar existencias, elaborar cotizaciones y dar seguimiento a tus pedidos por WhatsApp o correo.</li>
            <li>Coordinar entregas en sucursal o envíos por paquetería.</li>
            <li>Atender dudas sobre tallas, cambios, devoluciones y facturación cuando corresponda.</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
            4. Uso de cookies y medición de visitas
          </h2>
          <p>
            Este catálogo utiliza almacenamiento técnico necesario para conservar temporalmente los
            productos que agregas a tu lista de pedido y recordar tu preferencia de privacidad.
          </p>
          <p>
            Asimismo, puede emplear estadísticas anónimas de visitas y, únicamente si aceptas las
            cookies opcionales en el banner de este catálogo, herramientas de analítica como Google
            Analytics o Meta Pixel para conocer qué modelos se consultan más y mejorar la experiencia
            de compra. Puedes cambiar tu elección en cualquier momento desde la opción{" "}
            <strong>Configurar cookies</strong> ubicada al pie del catálogo.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
            5. Derechos ARCO y revocación
          </h2>
          <p>
            Puedes solicitar el acceso, rectificación, cancelación u oposición respecto a tus datos
            personales comunicándote directamente con <strong>{storeName}</strong>
            {contactEmail ? ` al correo ${contactEmail}` : ""}
            {contactPhone ? ` o al WhatsApp ${contactPhone}` : ""}.
          </p>
        </section>

        <section className="pt-4 border-t border-[#EDE7DA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B7A71]">
          <Link href={`${catalogHref}/terminos`} className="text-[#556B5D] font-semibold hover:underline">
            Ver Términos y Condiciones de {storeName} →
          </Link>
        </section>
      </LegalPageShell>
    );
  }

  return (
    <LegalPageShell
      badge="Catálogo Digital"
      title={`Términos y Condiciones — ${storeName}`}
      subtitle={`Condiciones generales aplicables a cotizaciones, pedidos y compras realizadas en el catálogo digital de ${storeName}.`}
      lastUpdated={PLATFORM_LEGAL.lastUpdated}
      backHref={catalogHref}
      backLabel="Volver al catálogo"
      footerNote={`© ${new Date().getFullYear()} ${storeName} · Catálogo Digital`}
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          1. Información del vendedor
        </h2>
        <p>
          El presente catálogo digital es administrado directamente por <strong>{storeName}</strong>
          {storeRfc ? ` (RFC: ${storeRfc})` : ""}
          {storeAddress ? `, ubicado en ${storeAddress}` : ""}. Toda cotización, venta, envío y
          garantía se acuerda directamente con el establecimiento.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          2. Precios, moneda y disponibilidad
        </h2>
        <ul className="list-disc pl-5 space-y-1 text-[#4B5851]">
          <li>Todos los precios mostrados están expresados en Pesos Mexicanos (MXN), salvo que se indique lo contrario.</li>
          <li>La disponibilidad por talla, color y manga está sujeta a existencias en tiempo real; al enviarse una cotización o compra, la tienda confirma el apartado definitivo.</li>
          <li>En caso de un error evidente de captura en precio o inventario, la tienda te notificará antes de confirmar el cargo o envío.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          3. Cotizaciones y confirmación de pedidos
        </h2>
        <p>
          Cuando envías tu lista de prendas por WhatsApp se genera un folio de cotización de
          referencia para agilizar la atención. Los pedidos se consideran confirmados una vez
          validada la existencia y el pago correspondiente con {storeName}.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          4. Envíos, entregas y cambios
        </h2>
        <p>
          Los costos y tiempos de envío, así como las condiciones para cambios de talla o
          devoluciones por defecto de confección, se confirman al momento de concretar el pedido
          con {storeName}. Se recomienda revisar la guía de tallas disponible en cada prenda antes
          de finalizar tu solicitud.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          5. Atención al cliente
        </h2>
        <p>
          Para dudas sobre tu pedido, facturación o garantías, comunícate directamente con{" "}
          <strong>{storeName}</strong>
          {contactPhone ? ` vía teléfono o WhatsApp al ${contactPhone}` : ""}
          {contactEmail ? ` o al correo ${contactEmail}` : ""}.
        </p>
      </section>

      <section className="pt-4 border-t border-[#EDE7DA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B7A71]">
        <Link href={`${catalogHref}/privacidad`} className="text-[#556B5D] font-semibold hover:underline">
          Ver Aviso de Privacidad de {storeName} →
        </Link>
      </section>
    </LegalPageShell>
  );
}
