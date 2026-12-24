import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { NextRequest } = require("next/server");

function loadRoute(relPath, imports = {}) {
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

const TENANT_ID = randomUUID();
const VARIANT_ID = randomUUID();
const OTHER_VARIANT_ID = randomUUID();

test("/api/quotes/public ignora unitPrice del cliente y calcula precios reales en servidor", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-fixture";

  let insertedQuote = null;
  let insertedDetails = null;
  let pushedPayload = null;

  const supabaseStub = {
    createClient: () => ({
      from: (table) => {
        if (table === "tenants") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: TENANT_ID, is_active: true },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "variantes_producto") {
          return {
            select: () => ({
              eq: () => ({
                in: async () => ({
                  data: [
                    {
                      id: VARIANT_ID,
                      sale_price: 550,
                      is_active: true,
                      productos: { is_active: true, tenant_id: TENANT_ID },
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "cotizaciones") {
          return {
            insert: (row) => {
              insertedQuote = row;
              return {
                select: () => ({
                  single: async () => ({ data: { id: randomUUID() }, error: null }),
                }),
              };
            },
            delete: () => ({ eq: async () => ({ error: null }) }),
          };
        }
        if (table === "detalle_cotizaciones") {
          return {
            insert: async (rows) => {
              insertedDetails = rows;
              return { error: null };
            },
          };
        }
        throw new Error("Tabla inesperada: " + table);
      },
    }),
  };

  const rateLimitMod = loadRoute("../src/lib/security/rate-limit.ts");
  rateLimitMod.resetRateLimitsForTest();

  const { POST } = loadRoute("../src/app/api/quotes/public/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/security/rate-limit": rateLimitMod,
    "@/lib/push/send-push": {
      sendPushToTenant: async (_tenantId, payload) => {
        pushedPayload = payload;
        return { sent: 1 };
      },
    },
  });

  // 1. Cliente envía unitPrice manipulado ($1) para variante que cuesta $550
  const req1 = new NextRequest("https://example.test/api/quotes/public", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tenantId: TENANT_ID,
      clientName: "Cliente Prueba",
      clientPhone: "9991234567",
      items: [{ variantId: VARIANT_ID, quantity: 2, unitPrice: 1 }],
    }),
  });
  const res1 = await POST(req1);
  assert.equal(res1.status, 200);
  assert.equal(insertedQuote.subtotal, 1100);
  assert.equal(insertedQuote.total_amount, 1100);
  assert.equal(insertedDetails[0].unit_price, 550);
  assert.equal(insertedDetails[0].final_unit_price, 550);
  assert.equal(insertedDetails[0].subtotal, 1100);
  assert.ok(pushedPayload?.body.includes("1,100.00"));

  // 2. Variante inexistente o de otro tenant -> 400
  const req2 = new NextRequest("https://example.test/api/quotes/public", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tenantId: TENANT_ID,
      items: [{ variantId: OTHER_VARIANT_ID, quantity: 1, unitPrice: 500 }],
    }),
  });
  const res2 = await POST(req2);
  assert.equal(res2.status, 400);
});
