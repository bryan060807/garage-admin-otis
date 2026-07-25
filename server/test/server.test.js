const assert = require("node:assert/strict");
const test = require("node:test");

const {
  DEFAULT_HOST,
  DEFAULT_PORT,
  closeServer,
  startServer,
} = require("../src/server");

let server;
let baseUrl;
const calls = {
  health: [],
  logs: [],
};

const getProviderSummary = async () => ({
  configured: true,
  reachable: true,
  endpoint: "https://bridge.example.test:8443",
  lastStatus: 200,
  discoveryPath: "/admin/services",
  errorCategory: null,
});

const handlers = {
  async listServices() {
    return {
      status: 200,
      body: {
        ok: true,
        items: [
          {
            name: "trackmaster-api",
            host: "windows",
            runtime: { manager: "pm2", status: "running" },
          },
        ],
        sources: {
          bridge: { ok: false, error: "Bridge provider unavailable in test." },
          memory: { ok: false, error: "Memory enrichment is outside this slice." },
        },
      },
    };
  },
  async getServiceHealth(serviceName) {
    calls.health.push(serviceName);
    return {
      status: 200,
      body: {
        ok: true,
        serviceName,
        host: "windows",
        manager: "pm2",
        status: 200,
        verification: { method: "http", ok: true },
      },
    };
  },
  async getServiceLogs(serviceName) {
    calls.logs.push(serviceName);
    return {
      status: 200,
      body: {
        ok: true,
        serviceName,
        host: "windows",
        manager: "pm2",
        logs: "x".repeat(12000),
        logsTruncated: true,
        preview: "bounded-preview",
      },
    };
  },
};

async function get(path, init) {
  return fetch(`${baseUrl}${path}`, init);
}

function assertJsonNoStore(response) {
  assert.match(response.headers.get("content-type") || "", /^application\/json\b/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
}

test.before(async () => {
  server = await startServer({ host: DEFAULT_HOST, port: 0, handlers, getProviderSummary });
  const address = server.address();
  baseUrl = `http://${address.address}:${address.port}`;
});

test.after(async () => {
  await closeServer(server);
});

test("GET /health returns process health with no-store JSON", async () => {
  const response = await get("/health");
  assert.equal(response.status, 200);
  assertJsonNoStore(response);
  const body = await response.json();
  assert.deepEqual(body, {
    ok: true,
    service: "garage-admin-otis-control-plane",
    status: "ok",
    providers: {
      windows: { configured: true },
      adminBridge: {
        configured: true,
        reachable: true,
        endpoint: "https://bridge.example.test:8443",
        lastStatus: 200,
        discoveryPath: "/admin/services",
        errorCategory: null,
      },
    },
  });
  assert.doesNotMatch(JSON.stringify(body), /token|credential|password/i);
});

test("GET /services returns inventory shape when the bridge provider is unavailable", async () => {
  const response = await get("/services");
  const body = await response.json();

  assert.equal(response.status, 200);
  assertJsonNoStore(response);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.items));
  assert.equal(body.items[0].name, "trackmaster-api");
  assert.equal(body.sources.bridge.ok, false);
  assert.equal(typeof body.sources.bridge.error, "string");
});

test("a valid service health request reaches the migrated handler", async () => {
  const response = await get("/services/trackmaster-api/health");
  const body = await response.json();

  assert.equal(response.status, 200);
  assertJsonNoStore(response);
  assert.equal(body.ok, true);
  assert.equal(body.serviceName, "trackmaster-api");
  assert.equal(body.verification.method, "http");
  assert.deepEqual(calls.health, ["trackmaster-api"]);
});

test("invalid service names are rejected before service logic", async () => {
  const response = await get("/services/TrackMaster_API/health");
  const body = await response.json();

  assert.equal(response.status, 400);
  assertJsonNoStore(response);
  assert.deepEqual(body, {
    ok: false,
    error: { code: "invalid_service_name", message: "Invalid service name." },
  });
  assert.deepEqual(calls.health, ["trackmaster-api"]);
});

test("bounded logs preserve the migrated response shape", async () => {
  const response = await get("/services/trackmaster-api/logs");
  const body = await response.json();

  assert.equal(response.status, 200);
  assertJsonNoStore(response);
  assert.equal(body.serviceName, "trackmaster-api");
  assert.ok(body.logs.length <= 12000);
  assert.equal(body.logsTruncated, true);
  assert.equal(body.preview, "bounded-preview");
  assert.deepEqual(calls.logs, ["trackmaster-api"]);
});

test("action and restart routes do not exist", async () => {
  for (const [path, init] of [
    ["/actions", { method: "POST" }],
    ["/services/trackmaster-api/restart", { method: "POST" }],
    ["/restart", { method: "POST" }],
  ]) {
    const response = await get(path, init);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "not_found");
  }
});

test("unknown routes return a structured 404", async () => {
  const response = await get("/does-not-exist");
  assert.equal(response.status, 404);
  assertJsonNoStore(response);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: { code: "not_found", message: "Route not found." },
  });
});

test("the default listener is loopback on port 3011", async () => {
  assert.equal(DEFAULT_HOST, "127.0.0.1");
  assert.equal(DEFAULT_PORT, 3011);

  const defaultBoundServer = await startServer({ port: 0, handlers, getProviderSummary });
  try {
    assert.equal(defaultBoundServer.address().address, "127.0.0.1");
  } finally {
    await closeServer(defaultBoundServer);
  }
});

test("the server closes gracefully and stops accepting requests", async () => {
  const closingServer = await startServer({ host: DEFAULT_HOST, port: 0, handlers, getProviderSummary });
  const address = closingServer.address();
  const closingUrl = `http://${address.address}:${address.port}/health`;

  assert.equal((await fetch(closingUrl)).status, 200);
  await closeServer(closingServer);
  assert.equal(closingServer.listening, false);
  await assert.rejects(fetch(closingUrl));
});