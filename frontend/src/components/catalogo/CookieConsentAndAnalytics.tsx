"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import Script from "next/script";
import { Cookie, ShieldCheck, X } from "lucide-react";
import {
  COOKIE_CONSENT_CHANGED_EVENT,
  COOKIE_SETTINGS_EVENT,
  getCookieConsent,
  sanitizeGaMeasurementId,
  sanitizeMetaPixelId,
  setCookieConsent,
  type CookieConsentChoice,
} from "@/lib/analytics/catalog-analytics";

interface CookieConsentAndAnalyticsProps {
  slug: string;
  gaMeasurementId?: string | null;
  metaPixelId?: string | null;
}

type ConsentSnapshot = CookieConsentChoice | null | "hydrating";

function subscribeToConsent(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(COOKIE_CONSENT_CHANGED_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(COOKIE_CONSENT_CHANGED_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function getConsentSnapshot(): ConsentSnapshot {
  return getCookieConsent();
}

function getConsentServerSnapshot(): ConsentSnapshot {
  return "hydrating";
}

export function CookieConsentAndAnalytics({
  slug,
  gaMeasurementId,
  metaPixelId,
}: CookieConsentAndAnalyticsProps) {
  const consent = useSyncExternalStore(
    subscribeToConsent,
    getConsentSnapshot,
    getConsentServerSnapshot
  );
  const [isManualOpen, setIsManualOpen] = useState(false);

  const cleanGaId = sanitizeGaMeasurementId(gaMeasurementId);
  const cleanPixelId = sanitizeMetaPixelId(metaPixelId);
  const hasOptionalTrackers = Boolean(cleanGaId || cleanPixelId);

  useEffect(() => {
    const handleOpen = () => setIsManualOpen(true);
    window.addEventListener(COOKIE_SETTINGS_EVENT, handleOpen);
    return () => {
      window.removeEventListener(COOKIE_SETTINGS_EVENT, handleOpen);
    };
  }, []);

  const handleChoose = (choice: CookieConsentChoice) => {
    setCookieConsent(choice);
    setIsManualOpen(false);
  };

  const allowMarketingTrackers = consent === "all";
  const showBanner = consent === null || isManualOpen;

  return (
    <>
      {/* Scripts de analítica de terceros de la tienda: SOLO se cargan si el visitante aceptó cookies */}
      {allowMarketingTrackers && cleanGaId && (
        <>
          <Script
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cleanGaId)}`}
            strategy="afterInteractive"
          />
          <Script id={`ga4-init-${cleanGaId}`} strategy="afterInteractive">
            {`
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              gtag('js', new Date());
              gtag('config', ${JSON.stringify(cleanGaId)}, { anonymize_ip: true });
            `}
          </Script>
        </>
      )}

      {allowMarketingTrackers && cleanPixelId && (
        <Script id={`meta-pixel-init-${cleanPixelId}`} strategy="afterInteractive">
          {`
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            fbq('init', ${JSON.stringify(cleanPixelId)});
            fbq('track', 'PageView');
          `}
        </Script>
      )}

      {/* Banner de consentimiento discreto */}
      {showBanner && (
        <aside
          aria-label="Preferencias de cookies y privacidad"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-md z-50 rounded-2xl bg-[#26302B] text-[#FAF7F2] border border-[#C49A5A]/50 shadow-2xl p-4 sm:p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#C49A5A] uppercase tracking-wider">
              <Cookie className="w-4 h-4 shrink-0" />
              <span>Cookies y Privacidad</span>
            </div>
            <button
              type="button"
              onClick={() => handleChoose("necessary")}
              aria-label="Usar solo cookies necesarias y cerrar aviso"
              className="text-[#8FA393] hover:text-white transition-colors p-0.5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="mt-2 text-xs text-[#E7E3DA] leading-relaxed">
            Usamos almacenamiento técnico necesario para tu lista de pedido
            {hasOptionalTrackers
              ? " y cookies opcionales de analítica para medir visitas y mejorar el catálogo."
              : " y estadísticas agregadas para mejorar el catálogo."}{" "}
            Consulta nuestro{" "}
            <Link
              href={`/catalogo/${encodeURIComponent(slug)}/privacidad`}
              className="text-[#C49A5A] font-semibold underline hover:text-[#E5C185]"
            >
              Aviso de Privacidad
            </Link>
            .
          </p>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleChoose("all")}
              className="flex-1 min-w-[130px] px-3.5 py-2 rounded-xl bg-[#C49A5A] hover:bg-[#B28848] text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Aceptar todas
            </button>
            <button
              type="button"
              onClick={() => handleChoose("necessary")}
              className="flex-1 min-w-[130px] px-3.5 py-2 rounded-xl bg-[#323F38] hover:bg-[#3D4C44] text-[#E7E3DA] border border-[#4A5A51] text-xs font-semibold transition-colors cursor-pointer"
            >
              Solo necesarias
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
