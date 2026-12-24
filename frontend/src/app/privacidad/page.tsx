import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/legal/LegalPageShell";
import { PLATFORM_LEGAL } from "@/lib/legal/platform-legal";

export const metadata: Metadata = {
  title: `Aviso de Privacidad — ${PLATFORM_LEGAL.productName}`,
  description: `Aviso de Privacidad de ${PLATFORM_LEGAL.productName}, operado por ${PLATFORM_LEGAL.companyName}.`,
};

export default function PlatformPrivacyPage() {
  return (
    <LegalPageShell
      badge="Documento Legal"
      title="Aviso de Privacidad"
      subtitle={`Información sobre el tratamiento de datos personales en la plataforma ${PLATFORM_LEGAL.productName}, operada por ${PLATFORM_LEGAL.companyName}.`}
      lastUpdated={PLATFORM_LEGAL.lastUpdated}
      backHref="/login"
      backLabel="Volver al acceso"
      footerNote={`${PLATFORM_LEGAL.companyName} · ${PLATFORM_LEGAL.productName} · Contacto: ${PLATFORM_LEGAL.contactEmail}`}
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          1. Identidad y domicilio del responsable
        </h2>
        <p>
          <strong>{PLATFORM_LEGAL.companyName}</strong> es responsable del tratamiento y protección
          de los datos personales recabados a través de la plataforma de gestión{" "}
          <strong>{PLATFORM_LEGAL.productName}</strong>, de conformidad con la Ley Federal de
          Protección de Datos Personales en Posesión de los Particulares vigente en{" "}
          {PLATFORM_LEGAL.country}. Para cualquier asunto relacionado con privacidad, puedes
          escribirnos a{" "}
          <a
            href={`mailto:${PLATFORM_LEGAL.contactEmail}`}
            className="text-[#556B5D] font-semibold underline"
          >
            {PLATFORM_LEGAL.contactEmail}
          </a>
          .
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          2. Datos personales que recabamos
        </h2>
        <p>
          Para crear y operar la cuenta de tu empresa dentro de la plataforma, podemos solicitar:
        </p>
        <ul className="list-disc pl-5 space-y-1 text-[#4B5851]">
          <li>Nombre completo y correo electrónico del administrador y usuarios autorizados.</li>
          <li>Datos comerciales de la empresa: nombre comercial, RFC (opcional), teléfono, WhatsApp, dirección y logotipo.</li>
          <li>Información operativa cargada por tu empresa: productos, inventario, cotizaciones, ventas y clientes propios.</li>
        </ul>
        <p>
          No almacenamos datos completos de tarjetas bancarias ni códigos de seguridad (CVV) en
          nuestros servidores.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          3. Finalidades del tratamiento
        </h2>
        <ul className="list-disc pl-5 space-y-1 text-[#4B5851]">
          <li>Crear, autenticar y administrar las cuentas de acceso y sucursales de cada empresa.</li>
          <li>Prestar las funciones del sistema: inventario, punto de venta, producción, cotizaciones y catálogo digital.</li>
          <li>Enviar notificaciones operativas y brindar soporte técnico relacionado con el servicio.</li>
          <li>Cumplir obligaciones legales y de seguridad informática (como bitácoras de auditoría y prevención de accesos indebidos).</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          4. Uso de cookies y tecnologías de medición
        </h2>
        <p>
          La plataforma utiliza cookies técnicas y almacenamiento local estrictamente necesarios para
          mantener la sesión iniciada, proteger el acceso y recordar preferencias operativas. También
          utilizamos analítica técnica agregada (sin venta de datos a terceros) para medir rendimiento
          y disponibilidad del sistema.
        </p>
        <p>
          En los catálogos públicos de cada tienda, cualquier herramienta adicional de medición o
          publicidad configurada por la tienda (como Google Analytics o Meta Pixel) únicamente se
          activa cuando el visitante otorga su consentimiento en el banner de cookies.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          5. Transferencias y encargados del tratamiento
        </h2>
        <p>
          Para operar el servicio en la nube nos apoyamos en proveedores de infraestructura,
          autenticación, almacenamiento y alojamiento web bajo controles de seguridad y cifrado en
          tránsito (HTTPS). No vendemos ni alquilamos tus datos personales a terceros.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          6. Derechos ARCO y contacto
        </h2>
        <p>
          Como titular de tus datos personales tienes derecho a acceder, rectificar, cancelar u
          oponerte a su tratamiento (derechos ARCO), así como revocar tu consentimiento. Para ejercer
          cualquiera de estos derechos, envía una solicitud al correo{" "}
          <a
            href={`mailto:${PLATFORM_LEGAL.contactEmail}`}
            className="text-[#556B5D] font-semibold underline"
          >
            {PLATFORM_LEGAL.contactEmail}
          </a>{" "}
          indicando el nombre de tu empresa y el correo asociado a la cuenta.
        </p>
      </section>

      <section className="pt-4 border-t border-[#EDE7DA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B7A71]">
        <span>Consulta también nuestros términos de uso del servicio.</span>
        <Link href="/terminos" className="text-[#556B5D] font-semibold hover:underline">
          Ver Términos y Condiciones →
        </Link>
      </section>
    </LegalPageShell>
  );
}
