const assert = require("node:assert/strict");
const test = require("node:test");

const config = require("../src/config");
const bridgeClient = require("../src/lib/bridgeClient");
const serviceDiscovery = require("../src/lib/serviceDiscovery");
const serviceOperations = require("../src/lib/serviceOperations");
const servicesRoutes = require("../src/routes/services");

async function withOperationMocks(items, callback, overrides = {}) {
  const previousListUnifiedServices = serviceDiscovery.listUnifiedServices;
  const previousGetLogs = bridgeClient.getLogs;
  const previousGetHealth = bridgeClient.getHealth;

  serviceDiscovery.listUnifiedServices = async () => ({ ok: true, items, sources: {} });
  if (overrides.getLogs) {
    bridgeClient.getLogs = overrides.getLogs;
  }
  if (overrides.getHealth) {
    bridgeClient.getHealth = overrides.getHealth;
  }

  try {
    return await callback();
  } finally {
    serviceDiscovery.listUnifiedServices = previousListUnifiedServices;
    bridgeClient.getLogs = previousGetLogs;
    bridgeClient.getHealth = previousGetHealth;
  }
}

test("service names are normalized and unknown services return structured errors", async () => {
  await withOperationMocks([], async () => {
    const missing = await serviceOperations.fetchServiceLogs("unknown");
    const notFound = await serviceOperations.fetchServiceHealth("missing-service");

    assert.equal(missing.status, 400);
    assert.equal(missing.data.code, "service_required");
    assert.equal(notFound.status, 404);
    assert.equal(notFound.data.code, "service_not_found");
    assert.equal(notFound.data.serviceName, "missing-service");
  });
});

test("Fedora logs remain behind the bridge and are bounded locally", async () => {
  const service = {
    name: "aibry-admin",
    displayName: "AIBRY Admin",
    host: "fedora",
    hasLogs: true,
    runtime: { status: "running", source: "bridge" },
    capabilities: {
      logs: { supported: true, executor: "fedora-bridge", mode: "bridge" },
    },
  };
  const remoteLogs = Array.from({ length: 700 }, (_, index) => `line-${index}-${"x".repeat(30)}`).join("\n");

  await withOperationMocks(
    [service],
    async () => {
      const result = await serviceOperations.fetchServiceLogs("aibry-admin");

      assert.equal(result.ok, true);
      assert.equal(result.executor, "fedora-bridge");
      assert.ok(result.data.logs.length <= 12000);
      assert.equal(result.data.logLength, remoteLogs.length);
      assert.equal(result.data.logsTruncated, true);
      assert.match(result.data.logs, /line-699/);
    },
    {
      getLogs: async () => ({ ok: true, status: 200, data: { logs: remoteLogs }, baseUrl: "http://127.0.0.1:4000" }),
    },
  );
});

test("Fedora health uses the existing bridge health call", async () => {
  const service = {
    name: "aibry-admin",
    displayName: "AIBRY Admin",
    host: "fedora",
    runtime: { status: "running", source: "bridge" },
    capabilities: {
      health: { supported: true, executor: "fedora-bridge", mode: "bridge-health" },
    },
  };

  await withOperationMocks(
    [service],
    async () => {
      const result = await serviceOperations.fetchServiceHealth("aibry-admin");

      assert.equal(result.ok, true);
      assert.equal(result.executor, "fedora-bridge");
      assert.equal(result.data.mode, "bridge-health");
      assert.equal(result.data.verification.method, "bridge");
    },
    {
      getHealth: async () => ({ ok: true, status: 200, data: { status: "ok" }, baseUrl: "http://127.0.0.1:4000" }),
    },
  );
});

test("bridge timeouts return a bounded structured failure", async () => {
  const previousFetch = global.fetch;
  const previousBaseUrl = config.bridgeBaseUrl;
  const previousTimeoutMs = config.bridgeTimeoutMs;

  try {
    config.bridgeBaseUrl = "http://127.0.0.1:49999";
    config.bridgeTimeoutMs = 1;
    global.fetch = async (_url, options = {}) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });

    const result = await bridgeClient.getHealth();

    assert.equal(result.ok, false);
    assert.equal(result.status, 504);
    assert.equal(result.errorCategory, "timeout");
    assert.equal(result.error, "Admin bridge request timed out.");
    assert.equal(typeof result.baseUrl, "string");
  } finally {
    global.fetch = previousFetch;
    config.bridgeBaseUrl = previousBaseUrl;
    config.bridgeTimeoutMs = previousTimeoutMs;
  }
});

test("the route boundary exposes only read-only GET routes", async () => {
  assert.deepEqual(servicesRoutes.routes.map(({ method, path }) => ({ method, path })), [
    { method: "GET", path: "/services" },
    { method: "GET", path: "/services/:service/logs" },
    { method: "GET", path: "/services/:service/health" },
  ]);
  assert.equal("restartService" in servicesRoutes, false);
  assert.equal("execute" in servicesRoutes, false);

  const handlers = servicesRoutes.createServicesHandlers({
    serviceDiscovery: { listUnifiedServices: async () => ({ ok: true, items: [{ name: "demo" }], sources: {} }) },
    serviceOperations: {
      fetchServiceLogs: async () => ({ ok: false, status: 404, data: { code: "service_not_found" }, error: "not found" }),
      fetchServiceHealth: async () => ({ ok: true, status: 200, data: { code: "health_check_completed" }, error: null }),
    },
  });
  const inventory = await handlers.listServices();
  const logs = await handlers.getServiceLogs("demo");
  const health = await handlers.getServiceHealth("demo");

  assert.equal(inventory.status, 200);
  assert.equal(logs.status, 404);
  assert.equal(logs.body.error, "not found");
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
});
