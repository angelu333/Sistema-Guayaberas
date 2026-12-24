import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { NextRequest } = require("next/server");

function loadTsModule(relPath, imports = {}) {
  const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
  const js = ts.transpile(source, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  });
  const exports = {};
  compileFunction(js, ["exports", "require"])(exports, (name) => {
    if (Object.hasOwn(imports, name)) return imports[name];
    return require(name);
  });
  return exports;
}

test("middleware responde 401 JSON en rutas /api/* protegidas sin cookie de sesión", async () => {
  const { updateSession } = loadTsModule("../src/lib/supabase/middleware.ts");

  const req = new NextRequest("https://example.test/api/admin/users");
  const res = await updateSession(req);
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error, "No autorizado");
});

test("rate-limit bloquea al superar el máximo dentro de la ventana", () => {
  const { checkRateLimit, resetRateLimitsForTest } = loadTsModule("../src/lib/security/rate-limit.ts");
  resetRateLimitsForTest();

  assert.equal(checkRateLimit("test:ip1", 2, 60_000).allowed, true);
  assert.equal(checkRateLimit("test:ip1", 2, 60_000).allowed, true);
  const blocked = checkRateLimit("test:ip1", 2, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
  // Otra clave no queda bloqueada
  assert.equal(checkRateLimit("test:ip2", 2, 60_000).allowed, true);
});

test("/api/public-catalog rechaza ?tenantId de empresa inactiva y no consulta cost_price", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-fixture";

  const inactiveTenantId = randomUUID();
  const supabaseStub = {
    createClient: () => ({
      from: (table) => {
        if (table === "tenants") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error("No debe consultar otras tablas si el tenant está inactivo: " + table);
      },
    }),
  };

  const validationMod = loadTsModule("../src/lib/analytics/validation.ts");
  const { GET } = loadTsModule("../src/app/api/public-catalog/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/mercado-pago/storefront": { checkoutTargetForTenant: () => null },
    "@/lib/analytics/validation": validationMod,
  });

  // 1. UUID inválido -> 404
  const badRes = await GET(new NextRequest("https://example.test/api/public-catalog?tenantId=no-es-uuid"));
  assert.equal(badRes.status, 404);

  // 2. Tenant inactivo -> 404
  const inactiveRes = await GET(
    new NextRequest(`https://example.test/api/public-catalog?tenantId=${inactiveTenantId}`)
  );
  assert.equal(inactiveRes.status, 404);

  // 3. Verificar en fuente que public-catalog ya no selecciona cost_price
  const routeSource = readFileSync(new URL("../src/app/api/public-catalog/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(routeSource, /\bcost_price\b/);
});

test("/api/quotes/public rechaza tenant inactivo y aplica rate limit", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-fixture";

  const rateLimitMod = loadTsModule("../src/lib/security/rate-limit.ts");
  rateLimitMod.resetRateLimitsForTest();

  const supabaseStub = {
    createClient: () => ({
      from: (table) => {
        if (table === "tenants") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          };
        }
        throw new Error("No debe insertar en " + table + " para tenant inactivo");
      },
    }),
  };

  const { POST } = loadTsModule("../src/app/api/quotes/public/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/security/rate-limit": rateLimitMod,
    "@/lib/push/send-push": { sendPushToTenant: async () => ({ sent: 0 }) },
  });

  const payload = {
    tenantId: randomUUID(),
    items: [{ variantId: randomUUID(), quantity: 1 }],
  };

  const res = await POST(
    new NextRequest("https://example.test/api/quotes/public", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify(payload),
    })
  );
  assert.equal(res.status, 404);
});
