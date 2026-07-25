const assert = require("node:assert/strict");
const test = require("node:test");

const bridgeClient = require("../src/lib/bridgeClient");
const serviceDiscovery = require("../src/lib/serviceDiscovery");
const windowsExecutor = require("../src/lib/windowsExecutor");

async function withServiceDiscoveryMocks(windowsSnapshot, callback, bridgeResult = null) {
  const previousDiscoverServices = bridgeClient.discoverServices;
  const previousGetWindowsRuntimeSnapshot = windowsExecutor.getWindowsRuntimeSnapshot;

  bridgeClient.discoverServices = async () =>
    bridgeResult || {
      ok: false,
      discoveryPath: "/admin/services",
      error: "Bridge discovery unavailable in test.",
    };
  windowsExecutor.getWindowsRuntimeSnapshot = async () => windowsSnapshot;

  try {
    return await callback();
  } finally {
    bridgeClient.discoverServices = previousDiscoverServices;
    windowsExecutor.getWindowsRuntimeSnapshot = previousGetWindowsRuntimeSnapshot;
  }
}

function healthyPm2(processName, pid = 1000) {
  return {
    processName,
    status: "online",
    pm2Status: "online",
    uptimeSeconds: 120,
    restarts: 1,
    pid,
    checkedAt: "2026-06-02T12:00:00.000Z",
  };
}

function windowsSnapshot(localHttp) {
  return {
    ok: true,
    checkedAt: "2026-06-02T12:00:00.000Z",
    pm2: {
      ok: true,
      checkedAt: "2026-06-02T12:00:00.000Z",
      statuses: {
        "garage-admin-v2": healthyPm2("garage-admin-v2", 3010),
      },
    },
    services: {
      "garage-admin-v2": {
        localHttp,
        localPort: {
          method: "tcp",
          ok: true,
          host: "127.0.0.1",
          port: 3010,
          checkedAt: "2026-06-02T12:00:00.000Z",
          ownerPid: 3010,
          ownerMatchesPm2Pid: true,
        },
        pm2: {
          status: "healthy",
          pm2Status: "online",
          warnings: [],
          pid: 3010,
        },
      },
    },
    error: null,
  };
}

test("PM2 online plus listening port plus HTTP timeout is degraded, not failed", async () => {
  await withServiceDiscoveryMocks(
    windowsSnapshot({
      method: "http",
      kind: "health-url",
      ok: false,
      url: "http://127.0.0.1:3010/health",
      checkedAt: "2026-06-02T12:00:00.000Z",
      code: "probe_timeout",
      errorCode: "probe_timeout",
      error: "Health probe timed out",
    }),
    async () => {
      const result = await serviceDiscovery.listUnifiedServices();
      const service = result.items.find((item) => item.name === "garage-admin-v2");

      assert.ok(service);
      assert.equal(service.status, "degraded");
      assert.equal(service.classification.severity, "warning");
      assert.equal(service.health.checks.localHttp.errorCode, "probe_timeout");
      assert.match(service.warnings.join(" "), /timed out/i);
    },
  );
});

test("healthy direct service checks remain healthy in service discovery", async () => {
  await withServiceDiscoveryMocks(
    windowsSnapshot({
      method: "http",
      kind: "health-url",
      ok: true,
      status: 200,
      url: "http://127.0.0.1:3010/health",
      checkedAt: "2026-06-02T12:00:00.000Z",
    }),
    async () => {
      const result = await serviceDiscovery.listUnifiedServices();
      const service = result.items.find((item) => item.name === "garage-admin-v2");

      assert.ok(service);
      assert.equal(service.health.status, "healthy");
      assert.equal(service.health.checks.localHttp.ok, true);
      assert.equal(service.classification.severity, "running");
      assert.equal(result.sources.memory.ok, false);
    },
  );
});

test("legacy GAv2 and the Otis control plane keep separate runtime identities and PID evidence", async () => {
  const checkedAt = "2026-06-02T12:00:00.000Z";
  await withServiceDiscoveryMocks(
    {
      ok: true,
      checkedAt,
      pm2: {
        ok: true,
        checkedAt,
        statuses: {
          "garage-admin-v2": healthyPm2("garage-admin-v2", 9001),
        },
      },
      services: {
        "garage-admin-v2": {
          localHttp: { method: "http", kind: "health-url", ok: true, status: 200, checkedAt },
          localPort: { method: "tcp", ok: true, port: 3010, ownerPid: 9001, ownerMatchesPm2Pid: true, checkedAt },
          pm2: { status: "healthy", pm2Status: "online", warnings: [], pid: 9001 },
          process: null,
        },
        "garage-admin-otis-control-plane": {
          localHttp: { method: "http", kind: "health-url", ok: true, status: 200, checkedAt },
          localPort: { method: "tcp", ok: true, port: 3011, ownerPid: 9002, ownerMatchesPm2Pid: null, checkedAt },
          pm2: null,
          process: { status: "healthy", warnings: [], pid: 9002, manager: "node", port: 3011, portOwnerPid: 9002 },
        },
      },
      error: null,
    },
    async () => {
      const result = await serviceDiscovery.listUnifiedServices();
      const legacy = result.items.find((item) => item.name === "garage-admin-v2");
      const controlPlane = result.items.find((item) => item.name === "garage-admin-otis-control-plane");

      assert.ok(legacy);
      assert.ok(controlPlane);
      assert.equal(legacy.inventory.localPort, 3010);
      assert.equal(legacy.pid, 9001);
      assert.equal(legacy.health.checks.localPort.ownerMatchesPm2Pid, true);
      assert.deepEqual(legacy.warnings, []);
      assert.equal(legacy.classification.type, "Operator Console");
      assert.equal(controlPlane.inventory.localPort, 3011);
      assert.equal(controlPlane.manager, "node");
      assert.equal(controlPlane.pid, 9002);
      assert.equal(controlPlane.health.checks.localPort.ownerPid, 9002);
      assert.equal(controlPlane.classification.groupKey, "admin");
      assert.equal(controlPlane.classification.type, "Control Plane");
      assert.equal(controlPlane.supports.restart, false);
      assert.equal(controlPlane.supports.logs, false);
    },
  );
});

test("Fedora bridge inventory is merged without a direct Fedora worker route", async () => {
  await withServiceDiscoveryMocks(
    { ok: true, checkedAt: "2026-06-02T12:00:00.000Z", pm2: { ok: true, statuses: {} }, services: {} },
    async () => {
      const result = await serviceDiscovery.listUnifiedServices();
      const service = result.items.find((item) => item.name === "node-agent");

      assert.ok(service);
      assert.equal(service.host, "fedora");
      assert.equal(service.status, "running");
      assert.equal(result.sources.bridge.ok, true);
    },
    {
      ok: true,
      discoveryPath: "/admin/services",
      data: {
        services: [{ name: "node-agent", host: "fedora", status: "running", hasLogs: true }],
      },
    },
  );
});
test("unconfigured bridge is exposed as a structured unavailable inventory provider", async () => {
  await withServiceDiscoveryMocks(
    { ok: true, checkedAt: "2026-06-02T12:00:00.000Z", pm2: { ok: true, statuses: {} }, services: {} },
    async () => {
      const result = await serviceDiscovery.listUnifiedServices();

      assert.equal(result.ok, true);
      assert.deepEqual(result.sources.bridge, {
        ok: false,
        configured: false,
        endpoint: null,
        discoveryPath: null,
        usedBaseline: false,
        errorCategory: "unconfigured",
        error: "Admin bridge provider is unavailable.",
      });
    },
    {
      ok: false,
      configured: false,
      endpoint: null,
      discoveryPath: null,
      errorCategory: "unconfigured",
      error: "Admin bridge provider is unavailable.",
    },
  );
});
