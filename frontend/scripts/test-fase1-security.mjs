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

const TENANT_A = randomUUID();
const TENANT_B = randomUUID();
const USER_A = randomUUID();
const USER_OTHER = randomUUID();

function makeJsonReq(url, body) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeUploadReq(file, tenantId) {
  const form = new FormData();
  if (file) form.append("file", file);
  if (tenantId) form.append("tenantId", tenantId);
  return new NextRequest("https://example.test/api/upload", {
    method: "POST",
    body: form,
  });
}

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

test("/api/upload rechaza anónimos, cross-tenant y archivos no imagen", async () => {
  let currentActor = null;
  let uploadedPath = null;

  const supabaseStub = {
    createClient: () => ({
      storage: {
        listBuckets: async () => ({ data: [{ name: "product-images" }] }),
        upload: async () => ({ error: null }),
        from: () => ({
          upload: async (path) => {
            uploadedPath = path;
            return { error: null };
          },
          getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
        }),
      },
    }),
  };

  const { POST } = loadRoute("../src/app/api/upload/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/supabase/verify-tenant": {
      requireInternalUser: async () => currentActor,
    },
  });

  // 1. Anónimo -> 401
  const validPng = new File([PNG_HEADER], "foto.png", { type: "image/png" });
  const r1 = await POST(makeUploadReq(validPng, TENANT_A));
  assert.equal(r1.status, 401);

  // 2. Usuario de Tenant A intentando subir a Tenant B -> 403
  currentActor = { userId: USER_A, tenantId: TENANT_A, role: "admin" };
  const r2 = await POST(makeUploadReq(validPng, TENANT_B));
  assert.equal(r2.status, 403);

  // 3. Archivo HTML disfrazado de .jpg -> 400 (magic bytes)
  const fakeImg = new File([Buffer.from("<html><script>alert(1)</script></html>")], "evil.jpg", {
    type: "image/jpeg",
  });
  const r3 = await POST(makeUploadReq(fakeImg, TENANT_A));
  assert.equal(r3.status, 400);

  // 4. PNG válido en su propio tenant -> 200 y ruta aislada por TENANT_A
  const r4 = await POST(makeUploadReq(validPng, TENANT_A));
  assert.equal(r4.status, 200);
  assert.ok(uploadedPath?.startsWith(`${TENANT_A}/`));
});

test("/api/push/* bloquea anónimos, cross-tenant y roles sin permiso", async () => {
  let currentActor = null;
  let pushedToTenant = null;
  let deletedFilter = {};

  const verifyStub = {
    requireInternalUser: async (expectedTenantId) => {
      if (!currentActor) return null;
      if (expectedTenantId && currentActor.tenantId !== expectedTenantId) return null;
      return currentActor;
    },
  };

  const sendPushStub = {
    sendPushToTenant: async (tenantId) => {
      pushedToTenant = tenantId;
      return { sent: 1 };
    },
  };

  const supabaseStub = {
    createClient: () => ({
      from: () => ({
        upsert: async () => ({ error: null }),
        delete: () => ({
          eq: (col, val) => {
            deletedFilter[col] = val;
            return {
              eq: (c2, v2) => {
                deletedFilter[c2] = v2;
                return {
                  eq: async (c3, v3) => {
                    deletedFilter[c3] = v3;
                    return { error: null };
                  },
                };
              },
            };
          },
        }),
      }),
    }),
  };

  const subRoute = loadRoute("../src/app/api/push/subscribe/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/supabase/verify-tenant": verifyStub,
  });
  const unsubRoute = loadRoute("../src/app/api/push/unsubscribe/route.ts", {
    "@supabase/supabase-js": supabaseStub,
    "@/lib/supabase/verify-tenant": verifyStub,
  });
  const testRoute = loadRoute("../src/app/api/push/test/route.ts", {
    "@/lib/push/send-push": sendPushStub,
    "@/lib/supabase/verify-tenant": verifyStub,
  });
  const saleRoute = loadRoute("../src/app/api/push/send-sale/route.ts", {
    "@/lib/push/send-push": sendPushStub,
    "@/lib/supabase/verify-tenant": verifyStub,
  });
  const quoteRoute = loadRoute("../src/app/api/push/send-quote/route.ts", {
    "@/lib/push/send-push": sendPushStub,
    "@/lib/supabase/verify-tenant": verifyStub,
  });

  // Anónimo rechazado en todos los endpoints push
  assert.equal(
    (await subRoute.POST(makeJsonReq("https://example.test/api/push/subscribe", {
      subscription: { endpoint: "https://push.test/1" },
      tenantId: TENANT_A,
      userId: USER_A,
    }))).status,
    403
  );
  assert.equal(
    (await quoteRoute.POST(makeJsonReq("https://example.test/api/push/send-quote", {
      tenantId: TENANT_A,
      quoteNumber: "COT-1",
    }))).status,
    403
  );

  // Autenticado como seller en Tenant A
  currentActor = { userId: USER_A, tenantId: TENANT_A, role: "seller" };

  // Cross-tenant rechazado
  assert.equal(
    (await saleRoute.POST(makeJsonReq("https://example.test/api/push/send-sale", {
      tenantId: TENANT_B,
      ticketNumber: "T-1",
    }))).status,
    403
  );

  // Suplantación de userId en /api/push/test rechazada
  assert.equal(
    (await testRoute.POST(makeJsonReq("https://example.test/api/push/test", {
      tenantId: TENANT_A,
      userId: USER_OTHER,
    }))).status,
    403
  );

  // Seller de Tenant A enviando venta de Tenant A -> 200
  const saleOk = await saleRoute.POST(makeJsonReq("https://example.test/api/push/send-sale", {
    tenantId: TENANT_A,
    ticketNumber: "T-1",
    total: "$100.00",
    totalItems: 1,
    saleId: randomUUID(),
  }));
  assert.equal(saleOk.status, 200);
  assert.equal(pushedToTenant, TENANT_A);

  // Rol production no puede disparar push de venta
  currentActor = { userId: USER_A, tenantId: TENANT_A, role: "production" };
  assert.equal(
    (await saleRoute.POST(makeJsonReq("https://example.test/api/push/send-sale", {
      tenantId: TENANT_A,
      ticketNumber: "T-2",
    }))).status,
    403
  );

  // Unsubscribe acotado a user_id y tenant_id del actor
  const unsubOk = await unsubRoute.POST(makeJsonReq("https://example.test/api/push/unsubscribe", {
    endpoint: "https://push.test/1",
    tenantId: TENANT_A,
  }));
  assert.equal(unsubOk.status, 200);
  assert.equal(deletedFilter.tenant_id, TENANT_A);
  assert.equal(deletedFilter.user_id, USER_A);
});
