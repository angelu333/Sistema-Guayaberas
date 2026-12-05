export const TEST_TENANT_ID = "11111111-1111-4111-8111-11111111be7e";
export const MAX_CHECKOUT_ITEM_QUANTITY = 20;
export const TEST_SLUG = "betel-pruebas";
export const LIVE_TENANT_ID = "98cb8d7c-202e-4cf0-857f-601abfe6b5ac";
export const LIVE_SLUG = "guayaberas-betel";
export const AVARIS_TENANT_ID = "37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06";
export const AVARIS_SLUG = "avaris-moda-atemporal";

export const checkoutStores = {
  test: {
    tenantId: TEST_TENANT_ID, slug: TEST_SLUG, name: "Betel Pruebas",
    api: "/api/test-checkout", adminApi: "/api/admin/test-checkout",
    payments: "/pagos-prueba", orders: "/pedidos-prueba",
    lastOrderKey: "betel-test-last-order", pilotStorageKey: "betel-pilot-key",
    reserve: "checkout_reserve",
  },
  live: {
    tenantId: LIVE_TENANT_ID, slug: LIVE_SLUG, name: "Guayaberas Betel",
    api: "/api/checkout", adminApi: "/api/admin/checkout",
    payments: "/pagos", orders: "/pedidos",
    lastOrderKey: "betel-live-last-order", pilotStorageKey: "betel-pilot-key",
    reserve: "checkout_reserve_live",
  },
  avaris: {
    tenantId: AVARIS_TENANT_ID, slug: AVARIS_SLUG, name: "Avaris Moda Atemporal",
    api: "/api/checkout-avaris", adminApi: "/api/admin/checkout-avaris",
    payments: "/pagos/avaris", orders: "/pedidos/avaris",
    lastOrderKey: "avaris-live-last-order", pilotStorageKey: "avaris-pilot-key",
    reserve: "checkout_reserve_avaris",
  },
} as const;

export type CheckoutTarget = keyof typeof checkoutStores;

export function checkoutTargetForTenant(tenantId?: string): CheckoutTarget | null {
  if (tenantId === LIVE_TENANT_ID) return "live";
  if (tenantId === AVARIS_TENANT_ID) return "avaris";
  if (tenantId === TEST_TENANT_ID) return "test";
  return null;
}
