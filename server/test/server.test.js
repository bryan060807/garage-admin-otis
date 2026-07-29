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
  actions: [],
  memory: [],
};

const actionHandlers = {
  async listProposals(filters) {
    calls.actions.push({ operation: "list", filters });
    return { status: 200, body: { ok: true, items: [], persistence: { volatile: true } } };
  },
  async getProposal(proposalId) {
    calls.actions.push({ operation: "get", proposalId });
    return { status: 200, body: { ok: true, proposal: { id: proposalId } } };
  },
  async createProposal(body) {
    calls.actions.push({ operation: "create", body });
    return { status: 201, body: { ok: true, proposal: { id: "created" } } };
  },
  async approveProposal(proposalId, body) {
    calls.actions.push({ operation: "approve", proposalId, body });
    return { status: 200, body: { ok: true, execution: { available: false } } };
  },
  async rejectProposal(proposalId, body) {
    calls.actions.push({ operation: "reject", proposalId, body });
    return { status: 200, body: { ok: true, execution: { available: false } } };
  },
};

const memoryProposalHandlers = {
  async listProposals() {
    calls.memory.push({ operation: "list" });
    return { status: 200, body: { ok: true, items: [], degraded: false } };
  },
  async readProposal(name) {
    calls.memory.push({ operation: "read", name });
    return { status: 200, body: { ok: true, item: { name, body: "# PATCH" }, degraded: false } };
  },
  async applyProposal(name, body) {
    calls.memory.push({ operation: "apply", name, body });
    return { status: 200, body: { ok: true, status: "applied", proposal: name } };
  },
  async neutralizeProposal(name, body) {
    calls.memory.push({ operation: "neutralize", name, body });
    return { status: 200, body: { ok: true, status: "neutralized", proposal: name } };
  },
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

function trustedMutationHeaders(extra = {}) {
  return {
    "Content-Type": "application/json",
    "X-AIBRY-AUTH": "test-action-token",
    "X-AIBRY-OPERATOR-ID": "garage-operator",
    Origin: "http://127.0.0.1:5173",
    ...extra,
  };
}

function assertJsonNoStore(response) {
  assert.match(response.headers.get("content-type") || "", /^application\/json\b/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
}

test.before(async () => {
  server = await startServer({
    host: DEFAULT_HOST,
    port: 0,
    handlers,
    actionHandlers,
    memoryProposalHandlers,
    actionAuthToken: "test-action-token",
    actionOperatorId: "garage-operator",
    getProviderSummary,
  });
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

test("only the exact proposal routes exist; execution and restart routes do not", async () => {
  for (const [path, init] of [
    ["/actions", { method: "POST" }],
    ["/services/trackmaster-api/restart", { method: "POST" }],
    ["/restart", { method: "POST" }],
    ["/execute", { method: "POST" }],
    ["/actions/proposals/11111111-1111-4111-8111-111111111111/execute", { method: "POST" }],
  ]) {
    const response = await get(path, init);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "not_found");
  }
});

test("read-only proposal routes do not require action mutation credentials", async () => {
  const list = await get("/actions/proposals?state=proposed&serviceName=trackmaster-api");
  assert.equal(list.status, 200);
  assertJsonNoStore(list);
  assert.deepEqual((await list.json()).items, []);

  const proposalId = "11111111-1111-4111-8111-111111111111";
  const item = await get(`/actions/proposals/${proposalId}`);
  assert.equal(item.status, 200);
  assert.equal((await item.json()).proposal.id, proposalId);
});

test("action mutations require configured timing-safe token authentication", async () => {
  const body = JSON.stringify({ actionType: "restart-service" });
  const missing = await get("/actions/proposals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.equal(missing.status, 401);
  assert.equal((await missing.json()).error.code, "action_auth_required");

  const originalConsoleError = console.error;
  const logged = [];
  console.error = (...entries) => logged.push(entries.join(" "));
  let invalid;
  try {
    invalid = await get("/actions/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AIBRY-AUTH": "wrong-action-token" },
      body,
    });
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(invalid.status, 403);
  const invalidText = await invalid.text();
  assert.doesNotMatch(invalidText, /wrong-action-token|test-action-token/);
  assert.doesNotMatch(logged.join(" "), /wrong-action-token|test-action-token/);

  const valid = await get("/actions/proposals", {
    method: "POST",
    headers: trustedMutationHeaders(),
    body,
  });
  assert.equal(valid.status, 201);
  assert.equal((await valid.json()).proposal.id, "created");
});

test("action mutations require an authorized operator and trusted Origin", async () => {
  const body = JSON.stringify({ actionType: "restart-service" });

  const missingOperator = await get("/actions/proposals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AIBRY-AUTH": "test-action-token",
      Origin: "http://127.0.0.1:5173",
    },
    body,
  });
  assert.equal(missingOperator.status, 401);
  assert.equal((await missingOperator.json()).error.code, "action_operator_required");

  const wrongOperator = await get("/actions/proposals", {
    method: "POST",
    headers: trustedMutationHeaders({ "X-AIBRY-OPERATOR-ID": "unknown-operator" }),
    body,
  });
  assert.equal(wrongOperator.status, 403);
  assert.equal((await wrongOperator.json()).error.code, "action_operator_forbidden");

  const missingOrigin = await get("/actions/proposals", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-AIBRY-AUTH": "test-action-token",
      "X-AIBRY-OPERATOR-ID": "garage-operator",
    },
    body,
  });
  assert.equal(missingOrigin.status, 403);
  assert.equal((await missingOrigin.json()).error.code, "action_origin_required");

  const wrongOrigin = await get("/actions/proposals", {
    method: "POST",
    headers: trustedMutationHeaders({ Origin: "https://evil.example.test" }),
    body,
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal((await wrongOrigin.json()).error.code, "action_origin_forbidden");

  const proposalId = "11111111-1111-4111-8111-111111111111";
  for (const operation of ["approve", "reject"]) {
    const response = await get(`/actions/proposals/${proposalId}/${operation}`, {
      method: "POST",
      headers: trustedMutationHeaders(),
      body: JSON.stringify({ expectedVersion: 1 }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).execution.available, false);
  }
});

test("missing action token configuration fails closed without affecting read-only services", async () => {
  const closedServer = await startServer({
    host: DEFAULT_HOST,
    port: 0,
    handlers,
    actionHandlers,
    actionAuthToken: "",
    getProviderSummary,
  });
  const address = closedServer.address();
  const closedBase = `http://${address.address}:${address.port}`;
  try {
    const mutation = await fetch(`${closedBase}/actions/proposals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-AIBRY-AUTH": "unused" },
      body: "{}",
    });
    assert.equal(mutation.status, 503);
    assert.equal((await mutation.json()).error.code, "action_auth_unconfigured");
    assert.equal((await fetch(`${closedBase}/services`)).status, 200);
  } finally {
    await closeServer(closedServer);
  }
});

test("POST proposal routes require bounded JSON and reject unsupported methods", async () => {
  const unsupported = await get("/actions/proposals", { method: "DELETE" });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "GET, POST");

  const wrongType = await get("/actions/proposals", {
    method: "POST",
    headers: trustedMutationHeaders({ "Content-Type": "text/plain" }),
    body: "{}",
  });
  assert.equal(wrongType.status, 415);

  const oversized = await get("/actions/proposals", {
    method: "POST",
    headers: trustedMutationHeaders(),
    body: JSON.stringify({ value: "x".repeat(33 * 1024) }),
  });
  assert.equal(oversized.status, 413);
});

test("read-only memory proposal routes expose only the exact collection and item paths", async () => {
  const proposalName = "2026-07-29-memory-review.patch.md";
  const list = await get("/memory/patch-proposals");
  assert.equal(list.status, 200);
  assertJsonNoStore(list);
  assert.deepEqual((await list.json()).items, []);

  const item = await get(`/memory/patch-proposals/${proposalName}`);
  assert.equal(item.status, 200);
  assert.equal((await item.json()).item.name, proposalName);

  const invalid = await get("/memory/patch-proposals/%2e%2e%2foutside.patch.md");
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, "invalid_proposal_path");

  const duplicated = await get(`/memory/patch-proposals/${proposalName}/${proposalName}`);
  assert.equal(duplicated.status, 400);
  assert.equal((await duplicated.json()).error.code, "invalid_proposal_path");
});

test("memory proposal mutations require authentication, configured operator, and trusted Origin", async () => {
  const proposalName = "2026-07-29-memory-review.patch.md";
  const path = `/memory/patch-proposals/${proposalName}/apply`;
  const body = JSON.stringify({ confirmation: `APPLY ${proposalName}` });

  const missingAuthentication = await get(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.equal(missingAuthentication.status, 401);
  assert.equal((await missingAuthentication.json()).error.code, "action_auth_required");

  const wrongOperator = await get(path, {
    method: "POST",
    headers: trustedMutationHeaders({ "X-AIBRY-OPERATOR-ID": "wrong-operator" }),
    body,
  });
  assert.equal(wrongOperator.status, 403);
  assert.equal((await wrongOperator.json()).error.code, "action_operator_forbidden");

  const wrongOrigin = await get(path, {
    method: "POST",
    headers: trustedMutationHeaders({ Origin: "https://evil.example.test" }),
    body,
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal((await wrongOrigin.json()).error.code, "action_origin_forbidden");

  const applied = await get(path, {
    method: "POST",
    headers: trustedMutationHeaders(),
    body,
  });
  assert.equal(applied.status, 200);
  assert.equal((await applied.json()).status, "applied");

  const neutralized = await get(`/memory/patch-proposals/${proposalName}/neutralize`, {
    method: "POST",
    headers: trustedMutationHeaders(),
    body: JSON.stringify({ confirmation: `NEUTRALIZE ${proposalName}` }),
  });
  assert.equal(neutralized.status, 200);
  assert.equal((await neutralized.json()).status, "neutralized");

  assert.deepEqual(calls.memory.slice(-2), [
    { operation: "apply", name: proposalName, body: { confirmation: `APPLY ${proposalName}` } },
    { operation: "neutralize", name: proposalName, body: { confirmation: `NEUTRALIZE ${proposalName}` } },
  ]);
});

test("memory proposal mutations require bounded JSON objects and reject unsupported methods", async () => {
  const proposalName = "2026-07-29-memory-review.patch.md";
  const applyPath = `/memory/patch-proposals/${proposalName}/apply`;
  const wrongType = await get(applyPath, {
    method: "POST",
    headers: trustedMutationHeaders({ "Content-Type": "text/plain" }),
    body: "{}",
  });
  assert.equal(wrongType.status, 415);

  const oversized = await get(applyPath, {
    method: "POST",
    headers: trustedMutationHeaders(),
    body: JSON.stringify({ confirmation: "x".repeat(33 * 1024) }),
  });
  assert.equal(oversized.status, 413);

  const unsupported = await get(`/memory/patch-proposals/${proposalName}`, { method: "DELETE" });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get("allow"), "GET");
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
