export const shippingCarriers = [
  { name: "Estafeta", url: "https://www.estafeta.com/rastrear-envio" },
  { name: "DHL", url: "https://www.dhl.com/mx-es/home/rastreo.html" },
  { name: "FedEx", url: "https://www.fedex.com/es-mx/tracking.html" },
  { name: "UPS", url: "https://www.ups.com/track?loc=es_MX" },
] as const;

export function carrierTrackingUrl(carrier: string | null | undefined) {
  return shippingCarriers.find(({ name }) => name === carrier)?.url ?? null;
}
