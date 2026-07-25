const assert = require("node:assert/strict");
const test = require("node:test");

const config = require("../src/config");
const bridgeClient = require("../src/lib/bridgeClient");
const { closeServer, startServer } = require("../src/server");

const CONFIG_KEYS = [
  "bridgeBaseUrl",
  "bridgeToken",
  "bridgeTimeoutMs",
  "bridgeLocalFallbackEnabled",
  "bridgeLocalFallbackUrl",
];

async function withBridge(overrides, fetchImplementation, callback) {
  const previousFetch = global.fetch;
  const snapshot = Object.fromEntries(CONFIG_KEYS.map((key) => [key, config[key]]));

  Object.assign(config, {
    bridgeBaseUrl: "",
    bridgeToken: "",
    bridgeTimeoutMs: 10000,
    bridgeLocalFallbackEnabled: false,
    bridgeLocalFallbackUrl: "http://127.0.0.1:4000",
    ...overrides,
  });
  global.fetch = fetchImplementation;

  try {
    return await callback();
  } finally {
    Object.assign(config, snapshot);
    global.fetch = previousFetch;
  }
}

function jsonResponse(body, status = 200) {
  return Response.json(body, { status });
}

test("an unconfigured bridge returns structured unavailable state without trying port 4000", async () => {
  let calls = 0;

  await withBridge({}, async () => {
    calls += 1;
    throw new Error("fetch must not be called");
  }, async () => {
    const health = await bridgeClient.getHealth();
    const provider = await bridgeClient.getProviderSummary();

    assert.equal(calls, 0);
    assert.deepEqual(
      {
        ok: health.ok,
        configured: health.configured,
        reachable: health.reachable,
        status: health.status,
        endpoint: health.endpoint,
        errorCategory: health.errorCategory,
      },
      {
        ok: false,
        configured: false,
        reachable: false,
        status: 503,
        endpoint: null,
        errorCategory: "unconfigured",
      },
    );
    assert.equal(provider.configured, false);
    assert.equal(provider.reachable, false);
    assert.equal(provider.endpoint, null);
    assert.equal(provider.errorCategory, "unconfigured");
  });
});

test("an explicit fallback URL is ignored while fallback is disabled", async () => {
  const urls = [];

  await withBridge({
    bridgeBaseUrl: "https://bridge.example.test:8443/",
    bridgeLocalFallbackEnabled: false,
    bridgeLocalFallbackUrl: "http://127.0.0.1:4000",
  }, async (url) => {
    urls.push(String(url));
    throw new Error("primary unavailable");
  }, async () => {
    const result = await bridgeClient.getHealth();
    assert.equal(result.ok, false);
    assert.equal(result.errorCategory, "network");
    assert.deepEqual(urls, ["https://bridge.example.test:8443/admin/health"]);
  });
});

test("an explicitly enabled local fallback is attempted after primary transport failure", async () => {
  const urls = [];

  await withBridge({
    bridgeBaseUrl: "https://bridge.example.test:8443/",
    bridgeLocalFallbackEnabled: true,
    bridgeLocalFallbackUrl: "http://127.0.0.1:4000",
  }, async (url) => {
    urls.push(String(url));
    if (urls.length === 1) throw new Error("primary unavailable");
    return jsonResponse({ ok: true });
  }, async () => {
    const result = await bridgeClient.getHealth();
    assert.equal(result.ok, true);
    assert.equal(result.endpoint, "http://127.0.0.1:4000");
    assert.deepEqual(urls, [
      "https://bridge.example.test:8443/admin/health",
      "http://127.0.0.1:4000/admin/health",
    ]);
  });
});

test("bridge timeout returns a structured timeout category", async () => {
  await withBridge({
    bridgeBaseUrl: "https://bridge.example.test/",
    bridgeTimeoutMs: 1,
  }, async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    });
  }), async () => {
    const result = await bridgeClient.getHealth();
    assert.equal(result.ok, false);
    assert.equal(result.status, 504);
    assert.equal(result.errorCategory, "timeout");
    assert.equal(result.endpoint, "https://bridge.example.test");
  });
});

test("successful bridge health reports sanitized connectivity metadata", async () => {
  await withBridge({ bridgeBaseUrl: "https://bridge.example.test:8443/" }, async () =>
    jsonResponse({ ok: true, privateDetail: "not returned by diagnostics" }), async () => {
    const result = await bridgeClient.getHealth();
    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.equal(result.endpoint, "https://bridge.example.test:8443");
    assert.equal(result.errorCategory, null);
    assert.equal(typeof result.durationMs, "number");
  });
});

test("successful service discovery reports its selected read-only path", async () => {
  const urls = [];

  await withBridge({ bridgeBaseUrl: "https://bridge.example.test/" }, async (url) => {
    urls.push(String(url));
    return jsonResponse({ services: [{ name: "admin-proxy" }] });
  }, async () => {
    const result = await bridgeClient.discoverServices();
    assert.equal(result.ok, true);
    assert.equal(result.discoveryPath, "/admin/services");
    assert.equal(result.status, 200);
    assert.equal(typeof result.durationMs, "number");
    assert.deepEqual(urls, ["https://bridge.example.test/admin/services"]);
  });
});

test("sanitized endpoints never contain paths, queries, usernames, or passwords", async () => {
  await withBridge({
    bridgeBaseUrl: "https://bridge-user:bridge-password@bridge.example.test:8443/admin?token=query-secret",
  }, async () => {
    throw new Error("invalid configuration must not fetch");
  }, async () => {
    const resolution = bridgeClient.resolveBridgeTargets();
    const serialized = JSON.stringify(resolution);

    assert.equal(resolution.ok, false);
    assert.equal(resolution.configured, true);
    assert.equal(resolution.errorCategory, "invalid_configuration");
    assert.equal(resolution.endpoint, "https://bridge.example.test:8443");
    assert.doesNotMatch(serialized, /bridge-user|bridge-password|query-secret|\/admin/);
  });
});

test("tokens and response bodies never appear in diagnostics or health output", async () => {
  const actualFetch = global.fetch;
  const secretToken = "diagnostic-token-must-not-appear";
  const secretBody = "private-response-value-must-not-appear";

  await withBridge({
    bridgeBaseUrl: "https://bridge.example.test:8443/",
    bridgeToken: secretToken,
  }, async () => jsonResponse({ ok: true, secretBody }), async () => {
    const diagnostics = await bridgeClient.runBridgeDiagnostics();
    const serializedDiagnostics = JSON.stringify(diagnostics);
    assert.equal(diagnostics.ok, true);
    assert.equal(diagnostics.discovery.discoveryPath, "/admin/services");
    assert.doesNotMatch(serializedDiagnostics, new RegExp(`${secretToken}|${secretBody}`));

    const server = await startServer({ host: "127.0.0.1", port: 0 });
    try {
      const address = server.address();
      const response = await actualFetch(`http://${address.address}:${address.port}/health`);
      const body = await response.text();
      assert.equal(response.status, 200);
      assert.doesNotMatch(body, new RegExp(`${secretToken}|${secretBody}`));
      const parsed = JSON.parse(body);
      assert.equal(parsed.providers.adminBridge.endpoint, "https://bridge.example.test:8443");
      assert.equal(parsed.providers.adminBridge.reachable, true);
    } finally {
      await closeServer(server);
    }
  });
});