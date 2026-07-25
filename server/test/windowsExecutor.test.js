const assert = require("node:assert/strict");
const test = require("node:test");

const windowsExecutor = require("../src/lib/windowsExecutor");

function pm2Snapshot(statuses = {}) {
  const checkedAt = "2026-06-02T12:00:00.000Z";
  const normalized = {};

  Object.entries(statuses).forEach(([processName, status]) => {
    normalized[processName] = {
      processName,
      status,
      pm2Status: status,
      uptimeSeconds: 120,
      restarts: 1,
      pid: 1000,
      checkedAt,
    };
  });

  return { ok: true, checkedAt, statuses: normalized, processes: {}, error: null };
}

test("verifyHttpUrl reports timeout probes without leaking AbortError text", async () => {
  const previousFetch = global.fetch;

  try {
    global.fetch = async (_url, options = {}) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          const error = new Error("This operation was aborted");
          error.name = "AbortError";
          reject(error);
        });
      });

    const result = await windowsExecutor.verifyHttpUrl("http://127.0.0.1:65530/health", 1, "health-url");

    assert.equal(result.ok, false);
    assert.equal(result.code, "probe_timeout");
    assert.equal(result.errorCode, "probe_timeout");
    assert.equal(result.error, "Health probe timed out");
  } finally {
    global.fetch = previousFetch;
  }
});

test("one rejected batch probe does not mark unrelated services as aborted", async () => {
  const definitions = [
    { serviceName: "slow-service", processName: "slow-service", localPort: 3101, healthUrl: "http://127.0.0.1:3101/health" },
    { serviceName: "healthy-service", processName: "healthy-service", localPort: 3102, healthUrl: "http://127.0.0.1:3102/health" },
  ];

  const snapshot = await windowsExecutor.getWindowsRuntimeSnapshot(definitions, {
    dependencies: {
      async getPm2ProcessStatuses() {
        return pm2Snapshot({ "slow-service": "online", "healthy-service": "online" });
      },
      async getListeningPortsSnapshot() {
        return {
          ok: true,
          checkedAt: "2026-06-02T12:00:00.000Z",
          ports: { 3101: { port: 3101, pid: 1000 }, 3102: { port: 3102, pid: 1000 } },
          error: null,
        };
      },
      async getRecentPm2ErrorHints() {
        return [];
      },
      async verifyHttpUrl(url) {
        if (url.includes("3101")) {
          const error = new Error("This operation was aborted");
          error.name = "AbortError";
          throw error;
        }

        return { method: "http", kind: "health-url", ok: true, status: 200, url, checkedAt: "2026-06-02T12:00:00.000Z" };
      },
      async checkLocalPort(port) {
        return { method: "tcp", ok: true, host: "127.0.0.1", port, checkedAt: "2026-06-02T12:00:00.000Z" };
      },
    },
  });

  assert.equal(snapshot.services["slow-service"].localHttp.errorCode, "probe_aborted");
  assert.equal(snapshot.services["slow-service"].localPort.ok, true);
  assert.equal(snapshot.services["healthy-service"].localHttp.ok, true);
});

test("PM2 and standalone Node listeners retain independent port-owner PID evidence", async () => {
  const requestedPm2Names = [];
  const definitions = [
    {
      serviceName: "garage-admin-v2",
      manager: "pm2",
      processName: "garage-admin-v2",
      localPort: 3010,
      healthUrl: "http://127.0.0.1:3010/health",
    },
    {
      serviceName: "garage-admin-otis-control-plane",
      manager: "node",
      processName: null,
      localPort: 3011,
      healthUrl: "http://127.0.0.1:3011/health",
    },
  ];

  const snapshot = await windowsExecutor.getWindowsRuntimeSnapshot(definitions, {
    dependencies: {
      async getPm2ProcessStatuses(processNames) {
        requestedPm2Names.push(...processNames);
        return pm2Snapshot({ "garage-admin-v2": "online" });
      },
      async getListeningPortsSnapshot() {
        return {
          ok: true,
          checkedAt: "2026-06-02T12:00:00.000Z",
          ports: { 3010: { port: 3010, pid: 1000 }, 3011: { port: 3011, pid: 2000 } },
          error: null,
        };
      },
      async getRecentPm2ErrorHints() {
        return [];
      },
      async verifyHttpUrl(url) {
        return { method: "http", kind: "health-url", ok: true, status: 200, url, checkedAt: "2026-06-02T12:00:00.000Z" };
      },
      async checkLocalPort(port) {
        return { method: "tcp", ok: true, host: "127.0.0.1", port, checkedAt: "2026-06-02T12:00:00.000Z" };
      },
    },
  });

  assert.deepEqual(requestedPm2Names, ["garage-admin-v2"]);
  assert.equal(snapshot.services["garage-admin-v2"].localPort.port, 3010);
  assert.equal(snapshot.services["garage-admin-v2"].localPort.ownerPid, 1000);
  assert.equal(snapshot.services["garage-admin-v2"].localPort.ownerMatchesPm2Pid, true);
  assert.deepEqual(snapshot.services["garage-admin-v2"].pm2.warnings, []);
  assert.equal(snapshot.services["garage-admin-otis-control-plane"].localPort.port, 3011);
  assert.equal(snapshot.services["garage-admin-otis-control-plane"].localPort.ownerPid, 2000);
  assert.equal(snapshot.services["garage-admin-otis-control-plane"].localPort.ownerMatchesPm2Pid, null);
  assert.equal(snapshot.services["garage-admin-otis-control-plane"].pm2, null);
  assert.equal(snapshot.services["garage-admin-otis-control-plane"].process.pid, 2000);
  assert.equal(snapshot.services["garage-admin-otis-control-plane"].process.status, "healthy");
});

test("Windows PM2 logs clamp requested lines and bound returned output", async () => {
  let receivedArgs = null;
  const result = await windowsExecutor.getServiceLogs(
    { serviceName: "taskmaster-api", processName: "taskmaster-api" },
    {
      lines: 5000,
      dependencies: {
        platform: "win32",
        async runPm2(args) {
          receivedArgs = args;
          return { stdout: "x".repeat(13000), stderr: "" };
        },
      },
    },
  );

  assert.equal(result.ok, true);
  assert.deepEqual(receivedArgs, ["logs", "taskmaster-api", "--lines", "500", "--nostream"]);
  assert.equal(result.data.requestedLines, 500);
  assert.equal(result.data.logs.length, 12000);
  assert.equal(result.data.logLength, 13000);
  assert.equal(result.data.logsTruncated, true);
});
