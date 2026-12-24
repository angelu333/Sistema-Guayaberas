import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/legal/LegalPageShell";
import { PLATFORM_LEGAL } from "@/lib/legal/platform-legal";

export const metadata: Metadata = {
  title: `Términos y Condiciones — ${PLATFORM_LEGAL.productName}`,
  description: `Términos y Condiciones de uso de ${PLATFORM_LEGAL.productName}, producto de ${PLATFORM_LEGAL.companyName}.`,
};

export default function PlatformTermsPage() {
  return (
    <LegalPageShell
      badge="Documento Legal"
      title="Términos y Condiciones de Uso"
      subtitle={`Condiciones aplicables al acceso y uso de la plataforma ${PLATFORM_LEGAL.productName}, desarrollada y operada por ${PLATFORM_LEGAL.companyName}.`}
      lastUpdated={PLATFORM_LEGAL.lastUpdated}
      backHref="/login"
      backLabel="Volver al acceso"
      footerNote={`${PLATFORM_LEGAL.companyName} · ${PLATFORM_LEGAL.productName} · Contacto: ${PLATFORM_LEGAL.contactEmail}`}
    >
      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          1. Aceptación de los términos
        </h2>
        <p>
          Al registrar una empresa o iniciar sesión en <strong>{PLATFORM_LEGAL.productName}</strong>,
          aceptas los presentes Términos y Condiciones establecidos por{" "}
          <strong>{PLATFORM_LEGAL.companyName}</strong>. Si utilizas la plataforma en representación
          de un taller, tienda o empresa, declaras contar con autorización para obligarla conforme a
          estas condiciones.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          2. Objeto del servicio
        </h2>
        <p>
          {PLATFORM_LEGAL.productName} es una herramienta de software como servicio (SaaS) diseñada
          para administrar catálogos, inventario por sucursal, punto de venta, producción,
          cotizaciones y catálogo digital público. {PLATFORM_LEGAL.companyName} provee la tecnología,
          mientras que cada empresa usuaria es responsable de la veracidad de sus precios,
          existencias, impuestos, entregas, garantías y atención a sus compradores finales.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          3. Cuentas, accesos y seguridad
        </h2>
        <ul className="list-disc pl-5 space-y-1 text-[#4B5851]">
          <li>Cada empresa es responsable de custodiar las credenciales de sus administradores, vendedores y personal.</li>
          <li>No está permitido compartir cuentas de administrador con terceros no autorizados ni intentar acceder a información de otras empresas.</li>
          <li>Está prohibido utilizar la plataforma para actividades ilícitas, fraude, envío de spam o distribución de contenido malicioso.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          4. Propiedad intelectual y datos del cliente
        </h2>
        <p>
          El código fuente, diseño de interfaz, marca de la plataforma y arquitectura pertenecen a{" "}
          <strong>{PLATFORM_LEGAL.companyName}</strong>. Por su parte, las fotografías, catálogos,
          logotipos, precios y registros comerciales cargados por cada tienda siguen siendo propiedad
          exclusiva de dicha tienda.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          5. Disponibilidad, soporte y planes
        </h2>
        <p>
          Trabajamos para mantener el servicio disponible de forma continua; sin embargo, pueden
          existir ventanas de mantenimiento programado o interrupciones ajenas por fallas de
          proveedores externos de red o nube. Las condiciones de plan, vigencia, renovaciones y
          alcance de soporte se rigen por el plan contratado con {PLATFORM_LEGAL.companyName}.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold font-[Outfit] text-[#26302B]">
          6. Contacto
        </h2>
        <p>
          Para dudas comerciales, soporte técnico o aclaraciones sobre estos términos, contáctanos en{" "}
          <a
            href={`mailto:${PLATFORM_LEGAL.contactEmail}`}
            className="text-[#556B5D] font-semibold underline"
          >
            {PLATFORM_LEGAL.contactEmail}
          </a>
          .
        </p>
      </section>

      <section className="pt-4 border-t border-[#EDE7DA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#6B7A71]">
        <span>Consulta cómo protegemos tus datos personales.</span>
        <Link href="/privacidad" className="text-[#556B5D] font-semibold hover:underline">
          Ver Aviso de Privacidad →
        </Link>
      </section>
    </LegalPageShell>
  );
}
