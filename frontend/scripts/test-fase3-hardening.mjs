import assert from "node:assert/strict";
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

test("/api/public-catalog sanea slug antes de consultar Supabase (sin inyección PostgREST)", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-fixture";

  let receivedSlugs = null;
  const supabaseStub = {
    createClient: () => ({
      from: (table) => {
        if (table === "tenants") {
          return {
            select: () => ({
              in: (_col, vals) => {
                receivedSlugs = vals;
                return {
                  eq: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: null, error: null }),
                    }),
                  }),
                };
              },
              ilike: () => ({
                neq: () => ({
                  eq: () => ({
                    limit: () => ({
                      maybeSingle: async () => ({ data: null, error: null }),
                    }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error("Tabla inesperada: " + table);
      },
    }),
  };

  const validationMod = loadRoute("../src/lib/analytics/validation.ts");
  const { GET } = loadRoute("../src/app/api/public-catalog/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/mercado-pago/storefront": {
      checkoutTargetForTenant: () => null,
    },
    "@/lib/analytics/validation": validationMod,
  });

  // Intento de inyección PostgREST con comas, paréntesis y puntos
  const req = new NextRequest(
    "https://example.test/api/public-catalog?slug=guayaberas-dzib,id.neq.0000"
  );
  const res = await GET(req);
  assert.equal(res.status, 404);
  assert.ok(Array.isArray(receivedSlugs));
  for (const s of receivedSlugs) {
    assert.match(s, /^[a-z0-9-]+$/);
  }
});

test("Service Worker sw.js excluye todas las rutas /api/ de la caché y usa CACHE_NAME v2", () => {
  const swSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(swSource, /const CACHE_NAME = "guayabera-manager-v2"/);
  assert.match(swSource, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(swSource, /url\.origin !== self\.location\.origin/);
});
