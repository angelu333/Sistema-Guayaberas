import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { compileFunction } from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { NextRequest } = require("next/server");

// Run the actual Route Handlers with only the authentication, database and
// provider calls substituted. No test reaches a hosted service.
function load(relativePath, imports = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const js = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  const exports = {};
  compileFunction(js, ["exports", "require"])(exports, (name) =>
    Object.hasOwn(imports, name) ? imports[name] : require(name),
  );
  return exports;
}

const crypto = load("../src/lib/mercado-pago/sandbox-crypto.ts");
const origin = "https://sandbox.example.com";
const endpoint = origin + "/api/admin/mercado-pago";
const tenantId = randomUUID();
const userId = randomUUID();
const key = randomBytes(32);
const config = {
  origin,
  clientId: "42",
  clientSecret: "secret-test-value",
  redirectUri: endpoint + "/callback",
  encryptionKey: key,
};
const sandbox = load("../src/lib/mercado-pago/sandbox.ts", {
  "@/lib/supabase/server": {},
  "./sandbox-crypto": crypto,
});

test("OAuth uses PKCE S256 and only accepts sandbox tokens", async (t) => {
  const verifier = crypto.createOAuthSecret();
  const state = crypto.createOAuthSecret();
  const url = new URL(sandbox.createAuthorizationUrl(config, state, verifier));
  assert.equal(url.origin, "https://auth.mercadopago.com.mx");
  assert.equal(url.searchParams.get("state"), state);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), crypto.hashOAuthSecret(verifier));
  assert.ok(!url.href.includes(verifier) && !url.href.includes(config.clientSecret));

  const payload = {
    live_mode: false, token_type: "bearer", scope: "write read offline_access", user_id: 100,
    access_token: "TEST-fake-access", refresh_token: "test-refresh", expires_in: 15552000,
  };
  const provider = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.test_token, true);
    assert.equal(body.code_verifier, verifier);
    assert.equal(body.redirect_uri, config.redirectUri);
    return Response.json(payload);
  });
  assert.equal((await sandbox.exchangeSandboxCode(config, "auth-code", verifier)).user_id, "100");
  payload.live_mode = true;
  await assert.rejects(sandbox.exchangeSandboxCode(config, "auth-code", verifier));
  payload.live_mode = false;
  payload.access_token = "APP_USR-fake";
  await assert.rejects(sandbox.exchangeSandboxCode(config, "auth-code", verifier));
  assert.equal(provider.mock.callCount(), 3);
});

test("callback cannot exchange a forged or reused state and stores only encrypted tokens", async () => {
  const state = crypto.createOAuthSecret();
  const filters = {};
  const update = {
    eq(field, value) { filters[field] = value; return this; },
    gt() { return this; },
    select() { return this; },
    async maybeSingle() {
      assert.deepEqual(filters, { tenant_id: tenantId, user_id: userId,
        state_hash: sandbox.sandboxStateHash(config, state), claimed: false });
      if (claimed) return { data: null };
      claimed = true;
      return { data: { verifier: "stored-verifier" } };
    },
  };
  let claimed = false;
  let exchangeCount = 0;
  const db = {
    from(table) {
      assert.equal(table, "mercado_pago_sandbox_oauth");
      return { update: () => update };
    },
    rpc(name, args) {
      assert.equal(name, "complete_mercado_pago_sandbox_oauth");
      assert.equal(args.p_tenant_id, tenantId);
      const context = sandbox.sandboxCredentialContext(config.clientId, tenantId, "100");
      assert.deepEqual(crypto.decryptSandboxCredentials(key, context, args.p_credentials), {
        accessToken: "TEST-fake-access", refreshToken: "test-refresh",
      });
      assert.throws(() => crypto.decryptSandboxCredentials(key, context + "-other", args.p_credentials));
      return { data: "connected" };
    },
  };
  const route = load("../src/app/api/admin/mercado-pago/callback/route.ts", {
    "@/lib/mercado-pago/sandbox-crypto": crypto,
    "@/lib/mercado-pago/sandbox": {
      ...sandbox,
      getSandboxConfig: () => config,
      getSandboxAdmin: async () => ({ db, tenantId, userId }),
      async exchangeSandboxCode(_config, code, verifier) {
        assert.equal(verifier, "stored-verifier");
        assert.equal(code, "fake-code");
        exchangeCount++;
        return { user_id: "100", expires_in: 100, access_token: "TEST-fake-access", refresh_token: "test-refresh" };
      },
    },
  });

  function callback(cookie) {
    return new NextRequest(config.redirectUri + "?code=fake-code&state=" + state, {
      headers: { Cookie: sandbox.sandboxStateCookie + "=" + cookie },
    });
  }
  const forged = await route.GET(callback(crypto.createOAuthSecret()));
  assert.match(forged.headers.get("Location"), /mp_sandbox=expired/);
  assert.equal(exchangeCount, 0);
  const valid = await route.GET(callback(state));
  assert.equal(valid.status, 303);
  assert.equal(valid.headers.get("Location"), origin + "/configuracion?mp_sandbox=connected#mercado-pago");
  assert.match(valid.headers.get("Set-Cookie"), /Max-Age=0/);
  const reused = await route.GET(callback(state));
  assert.match(reused.headers.get("Location"), /mp_sandbox=expired/);
  assert.equal(exchangeCount, 1);
});

test("sandbox order rejects cross-origin requests and mismatched seller or checkout URL", async (t) => {
  const sellerId = "100";
  const id = "ORDTST12345SANDBOX";
  const attempt = randomUUID();
  const credentials = crypto.encryptSandboxCredentials(
    key, sandbox.sandboxCredentialContext(config.clientId, tenantId, sellerId),
    { accessToken: "TEST-fake-access", refreshToken: "test-refresh" },
  );
  const query = {
    eq() { return this; },
    gt() { return this; },
    maybeSingle() { return { data: { seller_id: sellerId, credentials } }; },
  };
  const route = load("../src/app/api/admin/mercado-pago/test-order/route.ts", {
    "@/lib/mercado-pago/sandbox-crypto": crypto,
    "@/lib/mercado-pago/sandbox": {
      ...sandbox,
      getSandboxConfig: () => config,
      getSandboxAdmin: async () => ({ tenantId, db: { from: () => ({ select: () => query }) } }),
    },
  });
  const providerOrder = {
    id, external_reference: attempt, user_id: sellerId,
    total_amount: "100.00", currency: "MXN", country_code: "MEX",
    checkout_url: "https://www.mercadopago.com.mx/checkout/v1/redirect?order_id=" + id,
  };
  const provider = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.Authorization, "Bearer TEST-fake-access");
    assert.equal(options.headers["X-Idempotency-Key"], attempt);
    assert.equal(JSON.parse(options.body).total_amount, "100.00");
    return Response.json(providerOrder);
  });
  function request(requestOrigin) {
    return new NextRequest(endpoint + "/test-order", {
      method: "POST", headers: { Origin: requestOrigin, "Idempotency-Key": attempt },
    });
  }
  assert.equal((await route.POST(request("https://other.example.com"))).status, 404);
  assert.equal(provider.mock.callCount(), 0);
  const good = await route.POST(request(origin));
  assert.deepEqual(await good.json(), { id, checkoutUrl: providerOrder.checkout_url });
  providerOrder.user_id = "200";
  assert.equal((await route.POST(request(origin))).status, 502);
  providerOrder.user_id = sellerId;
  providerOrder.checkout_url = "https://attacker.example.com/checkout/v1/redirect?order_id=" + id;
  assert.equal((await route.POST(request(origin))).status, 502);
});
