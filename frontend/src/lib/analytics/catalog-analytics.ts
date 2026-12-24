"use client";

import { track } from "@vercel/analytics";
import { sanitizeGaMeasurementId, sanitizeMetaPixelId } from "./validation";

export { sanitizeGaMeasurementId, sanitizeMetaPixelId };

export type CookieConsentChoice = "all" | "necessary";

const CONSENT_STORAGE_KEY = "gm_cookie_consent_v1";
export const COOKIE_SETTINGS_EVENT = "gm:open-cookie-settings";
export const COOKIE_CONSENT_CHANGED_EVENT = "gm:cookie-consent-changed";

export function getCookieConsent(): CookieConsentChoice | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (val === "all" || val === "necessary") return val;
    return null;
  } catch {
    return null;
  }
}

export function setCookieConsent(choice: CookieConsentChoice): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, choice);
    window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_CHANGED_EVENT, { detail: choice }));
  } catch {
    // Ignorar errores de almacenamiento en navegación privada estricta
  }
}

export function openCookieSettings(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(COOKIE_SETTINGS_EVENT));
}

export type CatalogTrackEventName =
  | "catalog_view"
  | "product_view"
  | "add_to_cart"
  | "whatsapp_click"
  | "cart_whatsapp_submit";

type EventProps = Record<string, string | number | boolean | null | undefined>;

/**
 * Registra eventos en Vercel Analytics y, si el usuario aceptó cookies,
 * reenvía el evento a GA4 / Meta Pixel cuando estén configurados.
 */
export function trackCatalogEvent(eventName: CatalogTrackEventName, props: EventProps = {}): void {
  if (typeof window === "undefined") return;

  const cleanProps: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      cleanProps[k] = v;
    }
  }

  try {
    track(eventName, cleanProps);
  } catch {
    // No interrumpir navegación si analytics falla
  }

  if (getCookieConsent() !== "all") return;

  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
  };

  try {
    if (typeof win.gtag === "function") {
      win.gtag("event", eventName, cleanProps);
    }
  } catch {
    // Silenciar errores de terceros
  }

  try {
    if (typeof win.fbq === "function") {
      if (eventName === "product_view") {
        win.fbq("track", "ViewContent", cleanProps);
      } else if (eventName === "add_to_cart") {
        win.fbq("track", "AddToCart", cleanProps);
      } else if (eventName === "whatsapp_click" || eventName === "cart_whatsapp_submit") {
        win.fbq("track", "Lead", cleanProps);
      }
    }
  } catch {
    // Silenciar errores de terceros
  }
}
