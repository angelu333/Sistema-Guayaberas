import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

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

test("sanitizeGaMeasurementId valida y normaliza IDs de GA4 y rechaza entradas inválidas", () => {
  const { sanitizeGaMeasurementId } = loadTsModule("../src/lib/analytics/validation.ts");

  assert.equal(sanitizeGaMeasurementId(" g-ab12cd34ef "), "G-AB12CD34EF");
  assert.equal(sanitizeGaMeasurementId("G-1234567890"), "G-1234567890");
  assert.equal(sanitizeGaMeasurementId(""), null);
  assert.equal(sanitizeGaMeasurementId(null), null);
  assert.equal(sanitizeGaMeasurementId("G-123<script>"), null);
  assert.equal(sanitizeGaMeasurementId("UA-12345-1"), null);
});

test("sanitizeMetaPixelId acepta únicamente IDs numéricos válidos", () => {
  const { sanitizeMetaPixelId } = loadTsModule("../src/lib/analytics/validation.ts");

  assert.equal(sanitizeMetaPixelId(" 123456789012345 "), "123456789012345");
  assert.equal(sanitizeMetaPixelId(""), null);
  assert.equal(sanitizeMetaPixelId("12345"), null);
  assert.equal(sanitizeMetaPixelId("1234567890abc"), null);
  assert.equal(sanitizeMetaPixelId("1234567890');alert(1)//"), null);
});

test("PLATFORM_LEGAL conserva los datos configurados de Kaivo Ingenieria & Software", () => {
  const { PLATFORM_LEGAL } = loadTsModule("../src/lib/legal/platform-legal.ts");

  assert.equal(PLATFORM_LEGAL.companyName, "Kaivo Ingenieria & Software");
  assert.equal(PLATFORM_LEGAL.contactEmail, "grupokaivo@gmail.com");
  assert.equal(PLATFORM_LEGAL.productName, "Guayabera Manager");
});

test("middleware permite acceso público a /privacidad, /terminos y legales de /catalogo", async () => {
  const { NextRequest } = require("next/server");
  const { updateSession } = loadTsModule("../src/lib/supabase/middleware.ts");

  for (const path of ["/privacidad", "/terminos", "/catalogo/demo/privacidad", "/catalogo/demo/terminos"]) {
    const req = new NextRequest(`https://example.test${path}`);
    const res = await updateSession(req);
    assert.equal(res.status, 200, `Ruta pública ${path} no debería redirigir`);
    assert.equal(res.headers.get("location"), null);
  }
});
