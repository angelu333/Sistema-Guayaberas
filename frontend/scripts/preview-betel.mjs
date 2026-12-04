import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dependencyRoot = process.argv[2];
const visible = process.argv.includes("--show");
const showConnection = process.argv.includes("--connection");
const origin = "http://127.0.0.1:3018";
const ordersPage = origin + "/pedidos-prueba";
const paymentsPage = origin + "/pagos-prueba";
const localDatabase = "http://127.0.0.1:3999";
const catalog = "/catalogo/betel-pruebas";
const { chromium } = await import(pathToFileURL(resolve(dependencyRoot, "node_modules/playwright/index.mjs")).href);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: !visible,
  args: visible ? ["--start-maximized"] : [],
});
const tenantId = "11111111-1111-4111-8111-11111111be7e";
const variantId = "c7b467c3-c3fa-43a3-85d1-e18557654593";
const productId = randomUUID();
const token = "p".repeat(43);
const photo = "/products/valladolid.jpg";
const title = "Guayabera Valladolid";
const buyer = {
  name: "Ana Hernández", email: "ana@example.com", phone: "9991234567", postalCode: "97000",
  city: "Mérida", state: "Yucatán", neighborhood: "Centro", street: "Calle 60", exterior: "100", interior: "", references: "",
};
const items = [{ variantId, title, unitCents: 10000, quantity: 1, imageUrl: photo }];
const filters = { modelos: [], colores: [], tallas: [], mangas: [] };
const bundle = {
  tenant: { id: tenantId, name: "Betel Pruebas", slug: "betel-pruebas", bannerText: "BETEL PRUEBAS", whatsapp: null },
  filterOptions: filters,
  catalog: [{
    id: variantId, tenantId, productId, colorId: "blanco", sizeId: "m", sleeveTypeId: "corta",
    sku: "PRUEBA-M", salePrice: 100, totalStock: 10, isActive: true,
    product: { id: productId, name: title, description: "Guayabera de manga corta", images: [], imageUrl: photo },
    images: [{ id: "foto", url: photo, isPrimary: true }], color: { id: "blanco", name: "Azul marino", hexCode: "#243343" },
    size: { id: "m", name: "M" }, sleeveType: { id: "corta", name: "Manga corta" },
  }],
};
const fixture = (name, fulfillment, status = "paid") => ({
  id: randomUUID(), status, total_cents: 25000, created_at: new Date().toISOString(), fulfillment,
  tracking: fulfillment === "preparing" ? "" : "BETEL-64820", webhook_verified: false, buyer: { ...buyer, name }, items,
});

async function newPreview(viewport) {
  const settings = { shipping_cents: 15000, postal_codes: ["97000"], accepting_orders: true };
  const orders = [fixture(buyer.name, "preparing"), fixture("Sofía Méndez", "shipped"), fixture("Diego López", "delivered"), fixture("Carlos Díaz", "preparing", "pending")];
  const checks = { purchases: [], consultations: 0 };
  let sellerId = showConnection ? null : "1000001";
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const localUser = { id: randomUUID(), email: "betel@example.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const locationId = randomUUID();
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const localSession = {
    access_token: "local-fixture-token", refresh_token: "local-fixture-refresh", expires_at: expires, expires_in: 3600,
    token_type: "bearer", user: localUser,
  };
  await context.addCookies([{ name: "sb-127-auth-token", value: "base64-" + Buffer.from(JSON.stringify(localSession)).toString("base64url"), url: origin, sameSite: "Lax" }]);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const { pathname } = url;
    if (url.origin === "https://postali.app" && pathname === "/api/v1/mx/cp/97000") {
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: {
        cp: "97000", municipio: "Mérida", estado: "Yucatán", asentamientos: [{ nombre: "Centro" }],
      }});
    }
    if (url.origin === localDatabase) {
      const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (pathname === "/auth/v1/user") return route.fulfill({ headers, json: localUser });
      if (pathname === "/rest/v1/user_profiles") return route.fulfill({ headers, json: {
        tenant_id: tenantId, full_name: "Administración de prueba", role: "admin", location_id: locationId, is_active: true,
        tenants: { name: "Betel Pruebas", slug: "betel-pruebas", logo_url: null },
      }});
      if (pathname === "/rest/v1/ubicaciones") return route.fulfill({ headers, json: [{ id: locationId, tenant_id: tenantId, name: "Sucursal Matriz", is_active: true }] });
      return route.fulfill({ headers, json: [] });
    }
    if (url.origin !== origin) return route.abort();
    if (pathname === "/api/public-catalog") return route.fulfill({ json: bundle });
    if (pathname === "/api/test-checkout" && method === "GET") {
      return route.fulfill({ json: { enabled: settings.accepting_orders, connected: true, shippingCents: settings.shipping_cents, postalCodes: settings.postal_codes } });
    }
    if (pathname === "/api/test-checkout") {
      const payload = route.request().postDataJSON();
      checks.purchases.push(payload);
      orders.unshift({ ...fixture(payload.buyer.name, "preparing", "pending"), id: payload.id, total_cents: payload.expectedTotalCents, buyer: payload.buyer });
      return route.fulfill({ json: { id: payload.id, token, checkoutUrl: origin + "/vista-pasarela/" + payload.id } });
    }
    if (pathname.startsWith("/vista-pasarela/")) {
      const id = pathname.split("/").at(-1);
      const order = orders.find((entry) => entry.id === id);
      if (!order) return route.fulfill({ status: 404 });
      const result = url.searchParams.get("resultado");
      if (result && order.status === "pending") order.status = result === "aprobado" ? "paid" : "rejected";
      const action = result
        ? '<a href="' + catalog + "/pedido/" + id + "#" + token + '?retorno=prueba">Volver a tu pedido</a>'
        : '<a href="?resultado=aprobado">Simular pago aprobado</a><a href="?resultado=rechazado">Simular pago rechazado</a>';
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Simulador local de pago</title><style>body{margin:0;background:#f6f5f0;color:#26362e;font:16px system-ui}main{max-width:30rem;margin:7vh auto;background:white;border:1px solid #dedfd6;border-radius:12px;padding:1.5rem}a{display:inline-block;margin:0.4rem 1rem 0.4rem 0;color:#364e40}h1{font:2rem Georgia,serif}</style><main><h1>Pago de prueba</h1><p>Esta pantalla simula la respuesta de Mercado Pago con datos locales.</p>' + action + '</main></html>' });
    }
    if (pathname.startsWith("/api/test-checkout/order/")) {
      const order = orders.find((entry) => entry.id === pathname.split("/").at(-1));
      if (!order || route.request().headers()["x-order-token"] !== token) return route.fulfill({ status: 404, json: {} });
      checks.consultations++;
      return route.fulfill({ json: {
        id: order.id, status: order.status, totalCents: order.total_cents, subtotalCents: 10000, shippingCents: 15000,
        fulfillment: order.fulfillment, tracking: order.tracking, verifying: false, buyer: order.buyer, items,
      }});
    }
    if (pathname === "/api/admin/test-checkout") {
      if (method === "GET") return route.fulfill({ json: { installation: settings, sellerId, orders, canConnect: true, webhookUrl: "https://guayaberas-betel.vercel.app/api/test-checkout/webhook" } });
      const input = route.request().postDataJSON();
      if (input.action === "connect") {
        sellerId = "1000001";
        return route.fulfill({ json: { ok: true, sellerId } });
      }
      const order = orders.find((entry) => entry.id === input.id);
      if (input.action === "settings") {
        Object.assign(settings, { shipping_cents: input.shippingCents, postal_codes: input.postalCodes, accepting_orders: input.accepting });
      } else if (input.action === "fulfillment" && order?.status === "paid") {
        order.fulfillment = input.fulfillment;
        order.tracking = input.tracking;
      } else if (input.action === "cancel" && order?.status === "pending") order.status = "cancelled";
      return route.fulfill({ json: { ok: true } });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  return { page, context, orders, checks };
}

if (visible) {
  const { page, orders } = await newPreview(null);
  await page.goto(ordersPage);
  await page.getByRole("heading", { name: "Pedidos y envíos", exact: true }).waitFor();
  const mobileMenu = page.getByTitle("Abrir menú");
  if (await mobileMenu.isVisible()) await mobileMenu.click();
  await page.getByRole("navigation").getByRole("link", { name: "Mercado Pago", exact: true }).first().waitFor();
  if (await mobileMenu.isVisible()) await page.getByRole("navigation").getByRole("link", { name: "Pedidos y envíos", exact: true }).click();
  const payments = await page.context().newPage();
  await payments.goto(paymentsPage);
  const receipt = await page.context().newPage();
  await receipt.goto(origin + catalog + "/pedido/" + orders[0].id + "#" + token);
  const store = await page.context().newPage();
  await store.goto(origin + catalog);
  await store.getByText(title, { exact: true }).click();
  await store.getByRole("button", { name: "Agregar al Pedido", exact: true }).click();
  await store.getByTitle("Cerrar ventana").waitFor({ state: "hidden" });
  await store.getByRole("button", { name: /Mi Pedido \(/ }).click();
  await store.getByRole("button", { name: "Comprar con tarjeta · Prueba", exact: true }).click();
  await store.getByRole("dialog", { name: "Datos de envío" }).waitFor();
  if (showConnection) {
    await payments.getByRole("button", { name: "Conectar cuenta de prueba", exact: true }).click();
    await payments.getByLabel("Access Token de prueba").waitFor();
    await payments.bringToFront();
  } else await page.bringToFront();
  console.log("Vista abierta: envío, confirmación, pedidos y Mercado Pago.");
  await new Promise((resolve) => browser.once("disconnected", resolve));
} else {
  const output = mkdtempSync(join(tmpdir(), "guayabera-checkout-qa-"));
  console.log("Capturas de prueba: " + output);
  try {
    for (const [name, viewport] of [["desktop", { width: 1440, height: 950 }], ["mobile", { width: 390, height: 844 }]]) {
      const { page, context, checks } = await newPreview(viewport);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin + catalog);
      await page.getByText(title, { exact: true }).click();
      await page.getByRole("button", { name: "Agregar al Pedido", exact: true }).click();
      await page.getByTitle("Cerrar ventana").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: /Mi Pedido \(/ }).click();
      await page.getByRole("button", { name: "Comprar con tarjeta · Prueba", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Datos de envío" });
      const pay = form.getByRole("button", { name: "Continuar a Mercado Pago" });
      await form.locator('[name="postalCode"]').fill("99999");
      assert.equal(await pay.isDisabled(), true);
      await form.locator('[name="postalCode"]').fill("97000");
      await form.getByRole("button", { name: "Usar Mérida, Yucatán" }).click();
      assert.equal(await form.locator('select[name="state"]').inputValue(), "Yucatán");
      assert.equal(await form.locator('[name="city"]').inputValue(), "Mérida");
      for (const name of ["name", "email", "phone", "neighborhood", "street", "exterior"]) {
        await form.locator('[name="' + name + '"]').fill(buyer[name]);
      }
      await form.getByRole("checkbox").check();
      await page.screenshot({ path: resolve(output, "envio-" + name + ".png") });
      await pay.click();
      await page.getByRole("link", { name: "Simular pago aprobado" }).click();
      await page.getByRole("link", { name: "Volver a tu pedido" }).click();
      await page.getByRole("heading", { name: "Gracias por tu compra, Ana Hernández" }).waitFor();
      await page.getByText("Pago de prueba confirmado", { exact: true }).waitFor();
      assert.equal(await page.getByText(/Calle 60 100/).isVisible(), true);
      const photo = page.locator("img").first();
      await photo.waitFor();
      assert.equal(await photo.evaluate((img) => img.complete && img.naturalWidth > 0), true);
      assert.equal(checks.purchases.length, 1);
      assert.equal(checks.purchases[0].expectedTotalCents, 25000);
      await page.getByRole("button", { name: "Consultar pago" }).click();
      await page.getByRole("button", { name: "Consultar pago" }).waitFor();
      assert.ok(checks.consultations >= 2);
      await page.screenshot({ path: resolve(output, "confirmacion-" + name + ".png"), fullPage: true });

      await page.goto(ordersPage);
      await page.getByRole("heading", { name: "Pedidos y envíos", exact: true }).waitFor();
      const menu = page.getByTitle("Abrir menú");
      if (await menu.isVisible()) await menu.click();
      const paymentsLink = page.getByRole("navigation").getByRole("link", { name: "Mercado Pago", exact: true }).first();
      await paymentsLink.waitFor();
      if (await menu.isVisible()) await page.getByRole("navigation").getByRole("link", { name: "Pedidos y envíos", exact: true }).click();
      const preparing = page.locator("section").filter({ has: page.getByRole("heading", { name: /Por preparar/ }) });
      const order = preparing.locator("article").first();
      await order.getByRole("heading", { name: buyer.name }).waitFor();
      await page.screenshot({ path: resolve(output, "envios-" + name + ".png"), fullPage: true });
      await order.getByRole("textbox", { name: "Número de guía" }).fill("BETEL-83001");
      await order.getByRole("button", { name: "Marcar como enviado" }).click();
      const shipped = page.locator("section").filter({ has: page.getByRole("heading", { name: /Enviados/ }) });
      await shipped.getByText("BETEL-83001").waitFor();
      await shipped.locator("article").filter({ hasText: "BETEL-83001" }).getByRole("button", { name: "Marcar como entregado" }).click();
      const delivered = page.locator("section").filter({ has: page.getByRole("heading", { name: /Entregados/ }) });
      await delivered.getByText("BETEL-83001").waitFor();
      await page.getByRole("button", { name: /Otros estados de pago/ }).click();
      await page.getByText("Carlos Díaz", { exact: true }).waitFor();

      if (await menu.isVisible()) await menu.click();
      await paymentsLink.click();
      await page.waitForURL(paymentsPage);
      await page.getByRole("heading", { name: "Conexión con Mercado Pago" }).waitFor();
      await page.screenshot({ path: resolve(output, "mercado-pago-" + name + ".png"), fullPage: true });
      await page.getByRole("button", { name: "Actualizar conexión de prueba" }).click();
      await page.getByLabel("Access Token de prueba").fill("APP_USR-token-local-de-demostracion");
      await page.getByLabel("Firma secreta de Webhooks").fill("a".repeat(64));
      await page.getByRole("button", { name: "Verificar y guardar conexión" }).click();
      await page.getByText("Vendedor de prueba verificado y conexión guardada.").waitFor();
      await page.getByRole("spinbutton", { name: "Costo de envío (MXN)" }).fill("125");
      await page.getByRole("button", { name: "Guardar configuración" }).click();
      await page.getByText("¡Configuración guardada correctamente!").waitFor();
      await page.reload();
      assert.equal(await page.getByRole("spinbutton", { name: "Costo de envío (MXN)" }).inputValue(), "125");
      assert.deepEqual(errors, []);
      console.log("OK " + name + " · cobertura, sugerencias, compra, confirmación, consulta, guía, entrega y configuración");
      await context.close();
    }
  } finally { await browser.close(); }
}
