const { execFile } = require("child_process");
const fs = require("fs/promises");
const net = require("net");
const { promisify } = require("util");
const config = require("../config");
const { classifyPm2Health, extractEaddrinuseHints } = require("./pm2Health");

const execFileAsync = promisify(execFile);

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 120000;
const DEFAULT_VERIFICATION_TIMEOUT_MS = 5000;
const MAX_VERIFICATION_TIMEOUT_MS = 10000;
const DEFAULT_LOG_LINES = 200;
const MAX_LOG_LINES = 500;
const OUTPUT_LIMIT = 12000;
const LOG_TAIL_BYTES = 8192;
const RECENT_PM2_OBSERVATIONS = new Map();

function serviceKey(value) {
  return String(value || "").trim().toLowerCase();
}
function resolveTimeoutMs() {
  const configured = Number(config.windowsExecutorTimeoutMs);

  if (!Number.isFinite(configured) || configured <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }

  return Math.min(Math.max(Math.trunc(configured), 1000), MAX_TIMEOUT_MS);
}

function resolveVerificationTimeoutMs() {
  const configured = Number(config.windowsVerificationTimeoutMs);

  if (!Number.isFinite(configured) || configured <= 0) {
    return DEFAULT_VERIFICATION_TIMEOUT_MS;
  }

  return Math.min(Math.max(Math.trunc(configured), 500), MAX_VERIFICATION_TIMEOUT_MS);
}

function resolveLogLines(value) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_LOG_LINES;
  }

  return Math.min(Math.max(Math.trunc(parsed), 20), MAX_LOG_LINES);
}

function limitOutput(value) {
  const text = String(value || "");

  if (text.length <= OUTPUT_LIMIT) {
    return {
      value: text,
      length: text.length,
      truncated: false,
    };
  }

  return {
    value: text.slice(text.length - OUTPUT_LIMIT),
    length: text.length,
    truncated: true,
  };
}

function outputFields(stdout, stderr) {
  const limitedStdout = limitOutput(stdout);
  const limitedStderr = limitOutput(stderr);

  return {
    stdout: limitedStdout.value,
    stderr: limitedStderr.value,
    stdoutLength: limitedStdout.length,
    stderrLength: limitedStderr.length,
    stdoutTruncated: limitedStdout.truncated,
    stderrTruncated: limitedStderr.truncated,
  };
}

function commandOptions(timeoutMs, maxBuffer = 1024 * 1024) {
  return {
    env: {
      ...process.env,
      NO_COLOR: "1",
    },
    maxBuffer,
    timeout: timeoutMs,
    windowsHide: true,
  };
}

function pm2Invocation(pm2Args) {
  if (process.platform !== "win32") {
    return {
      command: "pm2",
      args: pm2Args,
    };
  }

  return {
    command: "cmd.exe",
    args: ["/d", "/s", "/c", ["pm2", ...pm2Args].join(" ")],
  };
}

function runPm2(pm2Args, timeoutMs, maxBuffer) {
  const invocation = pm2Invocation(pm2Args);

  return execFileAsync(invocation.command, invocation.args, commandOptions(timeoutMs, maxBuffer));
}

function runNetstat(timeoutMs, maxBuffer = 512 * 1024) {
  return execFileAsync("netstat.exe", ["-ano", "-p", "tcp"], commandOptions(timeoutMs, maxBuffer));
}

function errorMessage(error, fallback) {
  const limitedStderr = limitOutput(error?.stderr).value.trim();
  const limitedStdout = limitOutput(error?.stdout).value.trim();

  return limitedStderr || limitedStdout || error?.message || fallback;
}

function isPm2Unavailable(error, message) {
  const combined = `${error?.code || ""} ${error?.message || ""} ${error?.stderr || ""} ${error?.stdout || ""} ${message || ""}`
    .toLowerCase()
    .replace(/\s+/g, " ");

  return (
    error?.code === "ENOENT" ||
    combined.includes("not recognized as an internal or external command") ||
    combined.includes("pm2: command not found") ||
    combined.includes("cannot find path 'pm2'")
  );
}

async function verifyHttpUrl(url, timeoutMs, kind = "http") {
  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });

    clearTimeout(timeout);

    return {
      method: "http",
      kind,
      ok: response.ok,
      status: response.status,
      url,
      checkedAt,
      ...(response.ok ? {} : { code: "probe_failed", errorCode: "probe_failed", error: `HTTP ${response.status}` }),
    };
  } catch (error) {
    clearTimeout(timeout);
    const causeMessage = String(error?.cause?.message || "").trim();
    const aborted = error.name === "AbortError";
    const code = timedOut ? "probe_timeout" : aborted ? "probe_aborted" : "probe_failed";

    return {
      method: "http",
      kind,
      ok: false,
      url,
      checkedAt,
      code,
      errorCode: code,
      error: timedOut ? "Health probe timed out" : aborted ? "Health probe was aborted" : causeMessage || error.message,
    };
  }
}

function failedHttpProbe(url, kind, error, checkedAt) {
  const code = error?.name === "AbortError" ? "probe_aborted" : "probe_failed";

  return {
    method: "http",
    kind,
    ok: false,
    url: url || null,
    checkedAt,
    code,
    errorCode: code,
    error: code === "probe_aborted" ? "Health probe was aborted" : "Health probe failed",
  };
}

function failedTcpProbe(port, error, checkedAt) {
  return {
    method: "tcp",
    ok: false,
    host: "127.0.0.1",
    port: Number.isFinite(Number(port)) ? Number(port) : null,
    checkedAt,
    error: error?.message || "Port check failed",
  };
}

async function checkLocalPort(port, timeoutMs, host = "127.0.0.1") {
  const checkedAt = new Date().toISOString();

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    function finish(result) {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve({
        method: "tcp",
        ok: result.ok,
        host,
        port,
        checkedAt,
        ...(result.ok ? {} : { error: result.error || "Port check failed" }),
      });
    }

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish({ ok: true }));
    socket.once("timeout", () => finish({ ok: false, error: "Port check timed out" }));
    socket.once("error", (error) => finish({ ok: false, error: error.message }));
    socket.connect(port, host);
  });
}

function parsePm2ProcessList(payload) {
  const processes = JSON.parse(payload);
  return Array.isArray(processes) ? processes : [];
}

function pm2ProcessSnapshot(processInfo, checkedAt) {
  const startedAtMs = Number(processInfo?.pm2_env?.pm_uptime);

  return {
    processName: String(processInfo?.name || "").trim() || null,
    status: processInfo?.pm2_env?.status || "unknown",
    checkedAt,
    pm2Status: processInfo?.pm2_env?.status || "unknown",
    pid: Number.isInteger(processInfo?.pid) ? processInfo.pid : null,
    pmId: Number.isInteger(processInfo?.pm_id) ? processInfo.pm_id : null,
    uptimeSeconds:
      Number.isFinite(startedAtMs) && startedAtMs > 0 ? Math.max(0, Math.round((Date.now() - startedAtMs) / 1000)) : null,
    startedAt:
      Number.isFinite(startedAtMs) && startedAtMs > 0 ? new Date(startedAtMs).toISOString() : null,
    restarts: Number.isInteger(processInfo?.pm2_env?.restart_time) ? processInfo.pm2_env.restart_time : null,
    memoryBytes: Number.isFinite(processInfo?.monit?.memory) ? processInfo.monit.memory : null,
    cpuPercent: Number.isFinite(processInfo?.monit?.cpu) ? processInfo.monit.cpu : null,
  };
}

async function readLogTail(filePath, maxBytes = LOG_TAIL_BYTES) {
  const target = String(filePath || "").trim();

  if (!target) {
    return "";
  }

  try {
    const handle = await fs.open(target, "r");

    try {
      const stats = await handle.stat();
      const size = Number(stats?.size) || 0;

      if (size <= 0) {
        return "";
      }

      const length = Math.min(size, maxBytes);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, size - length);
      return buffer.toString("utf8");
    } finally {
      await handle.close();
    }
  } catch (_error) {
    return "";
  }
}

async function getRecentPm2ErrorHints(processInfo) {
  const stderrPath = processInfo?.pm2_env?.pm_err_log_path;
  const stdoutPath = processInfo?.pm2_env?.pm_out_log_path;
  const combined = [await readLogTail(stderrPath), await readLogTail(stdoutPath)].filter(Boolean).join("\n");

  if (!combined) {
    return [];
  }

  return extractEaddrinuseHints(
    combined
      .split(/\r?\n/)
      .map((line) => String(line || "").trim())
      .filter(Boolean)
      .slice(-40),
  );
}

function parseListeningPorts(payload, requestedPorts = []) {
  const requested = new Set(
    requestedPorts
      .map((port) => Number(port))
      .filter((port) => Number.isFinite(port) && port > 0),
  );
  const ports = {};

  for (const line of String(payload || "").split(/\r?\n/)) {
    const match = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i);

    if (!match) {
      continue;
    }

    const port = Number(match[1]);
    const pid = Number(match[2]);

    if (!Number.isFinite(port) || !Number.isFinite(pid)) {
      continue;
    }

    if (requested.size > 0 && !requested.has(port)) {
      continue;
    }

    ports[port] = {
      port,
      pid,
    };
  }

  return ports;
}

async function getListeningPortsSnapshot(ports = []) {
  const checkedAt = new Date().toISOString();

  if (process.platform !== "win32") {
    return {
      ok: false,
      checkedAt,
      ports: {},
      error: "Listening port ownership is only available on the Windows operator host.",
    };
  }

  try {
    const execution = await runNetstat(resolveVerificationTimeoutMs());
    return {
      ok: true,
      checkedAt,
      ports: parseListeningPorts(execution.stdout, ports),
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      checkedAt,
      ports: {},
      error: errorMessage(error, "Listening port ownership query failed"),
    };
  }
}

async function getPm2ProcessStatuses(processNames = []) {
  const checkedAt = new Date().toISOString();
  const requestedNames = new Set(
    processNames
      .map((processName) => serviceKey(processName))
      .filter(Boolean),
  );

  try {
    const execution = await runPm2(["jlist"], resolveVerificationTimeoutMs(), 512 * 1024);
    const processes = parsePm2ProcessList(execution.stdout);
    const statuses = {};
    const processMap = {};

    for (const processInfo of processes) {
      const processName = String(processInfo?.name || "").trim();
      const normalizedName = serviceKey(processName);

      if (!normalizedName) {
        continue;
      }

      if (requestedNames.size > 0 && !requestedNames.has(normalizedName)) {
        continue;
      }

      statuses[normalizedName] = pm2ProcessSnapshot(processInfo, checkedAt);
      processMap[normalizedName] = processInfo;
    }

    return {
      ok: true,
      checkedAt,
      statuses,
      processes: processMap,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      checkedAt,
      statuses: {},
      processes: {},
      error: errorMessage(error, "PM2 status query failed"),
    };
  }
}

async function getWindowsRuntimeSnapshot(runtimeDefinitions = [], options = {}) {
  const definitions = Array.isArray(runtimeDefinitions) ? runtimeDefinitions.filter(Boolean) : [];
  const pm2Definitions = definitions.filter(
    (definition) => String(definition.manager || "pm2").trim().toLowerCase() === "pm2" && definition.processName,
  );
  const checkedAt = new Date().toISOString();
  const timeoutMs = resolveVerificationTimeoutMs();
  const dependencies = {
    getPm2ProcessStatuses,
    getListeningPortsSnapshot,
    getRecentPm2ErrorHints,
    verifyHttpUrl,
    checkLocalPort,
    ...options.dependencies,
  };
  const pm2Snapshot = await dependencies.getPm2ProcessStatuses(pm2Definitions.map((definition) => definition.processName));
  const portSnapshot = await dependencies.getListeningPortsSnapshot(definitions.map((definition) => definition.localPort));

  const services = {};
  async function buildServiceChecks(definition) {
    const manager = String(definition.manager || "pm2").trim().toLowerCase();
    const isPm2Managed = manager === "pm2";
    const processKey = serviceKey(definition.processName || definition.serviceName);
    const liveStatus = isPm2Managed ? pm2Snapshot.statuses[processKey] || null : null;
    const processInfo = isPm2Managed ? pm2Snapshot.processes[processKey] || null : null;
    const recentErrorHints = processInfo ? await dependencies.getRecentPm2ErrorHints(processInfo) : [];
    const portOwner = Number.isFinite(Number(definition.localPort)) ? portSnapshot.ports[Number(definition.localPort)] || null : null;
    const checkUrl = definition.healthUrl || definition.localUrl || null;
    const checkKind = definition.healthUrl ? "health-url" : "local-url";
    const [localHttpResult, localPortResult] = await Promise.allSettled([
      checkUrl
        ? dependencies.verifyHttpUrl(checkUrl, timeoutMs, checkKind)
        : Promise.resolve(null),
      Number.isFinite(Number(definition.localPort))
        ? dependencies.checkLocalPort(Number(definition.localPort), timeoutMs)
        : Promise.resolve(null),
    ]);
    const localHttp =
      localHttpResult.status === "fulfilled" ? localHttpResult.value : failedHttpProbe(checkUrl, checkKind, localHttpResult.reason, checkedAt);
    const localPort =
      localPortResult.status === "fulfilled" ? localPortResult.value : failedTcpProbe(definition.localPort, localPortResult.reason, checkedAt);
    const pm2Health = !isPm2Managed
      ? null
      : liveStatus
      ? classifyPm2Health(
          {
            pm2Status: liveStatus.pm2Status || liveStatus.status,
            uptimeSeconds: liveStatus.uptimeSeconds,
            restartCount: liveStatus.restarts,
            pid: liveStatus.pid,
            port: definition.localPort,
            portOwnerPid: portOwner?.pid ?? null,
            lastErrorHints: recentErrorHints,
          },
          {
            minHealthyUptimeSeconds: config.pm2MinHealthyUptimeSeconds,
            flappingRestartThreshold: config.pm2FlappingRestartThreshold,
            highRestartThreshold: config.pm2HighRestartThreshold,
          },
          RECENT_PM2_OBSERVATIONS.get(processKey) || null,
        )
        : {
            status: pm2Snapshot.ok ? "errored" : "unknown",
            warnings: pm2Snapshot.ok ? ["PM2 process is missing from the current process list."] : [],
            lastErrorHints: [],
            restartCount: null,
            uptimeSeconds: null,
            pid: null,
            pm2Status: pm2Snapshot.ok ? "missing" : "unknown",
          };
    const processHealth = isPm2Managed
      ? null
      : {
          status:
            localHttp?.ok === true || localPort?.ok === true
              ? "healthy"
              : localHttp?.checkedAt && localPort?.checkedAt
                ? "failed"
                : "unknown",
          warnings: [],
          pid: portOwner?.pid ?? null,
          manager: manager || null,
          port: definition.localPort ?? null,
          portOwnerPid: portOwner?.pid ?? null,
        };

    if (isPm2Managed && liveStatus) {
      RECENT_PM2_OBSERVATIONS.set(processKey, {
        restartCount: liveStatus.restarts,
        checkedAt,
      });
    }

    return {
      key: serviceKey(definition.serviceName),
      checks: {
        localHttp,
        localPort: localPort
          ? {
              ...localPort,
              ownerPid: portOwner?.pid ?? null,
              ownerMatchesPm2Pid:
                isPm2Managed && portOwner?.pid != null && pm2Health?.pid != null ? portOwner.pid === pm2Health.pid : null,
            }
          : null,
        pm2: pm2Health,
        process: processHealth,
      },
    };
  }

  const checks = await Promise.allSettled(
    definitions.map((definition) => buildServiceChecks(definition)),
  );

  checks.forEach((result, index) => {
    if (result.status === "fulfilled") {
      services[result.value.key] = result.value.checks;
      return;
    }

    const definition = definitions[index] || {};
    const code = result.reason?.name === "AbortError" ? "probe_aborted" : "probe_failed";
    services[serviceKey(definition.serviceName)] = {
      localHttp: {
        method: "http",
        kind: definition.healthUrl ? "health-url" : "local-url",
        ok: false,
        url: definition.healthUrl || definition.localUrl || null,
        checkedAt,
        code,
        errorCode: code,
        error: code === "probe_aborted" ? "Health probe was aborted" : "Health probe failed",
      },
      localPort: null,
      pm2: null,
    };
  });

  return {
    ok: pm2Snapshot.ok,
    checkedAt,
    pm2: pm2Snapshot,
    ports: portSnapshot,
    services,
    error: pm2Snapshot.error || portSnapshot.error || null,
  };
}

function logsUnavailableResult(serviceName, processName) {
  const message = "Windows log executor is only available on the Windows operator host";

  return {
    ok: false,
    status: 503,
    data: {
      ok: false,
      code: "windows_executor_unavailable",
      message,
      serviceName: serviceName || null,
      host: "windows",
      executor: "windows-local",
      manager: "pm2",
      processName: processName || null,
      logs: "",
    },
    error: message,
    executor: "windows-local",
  };
}

function unsupportedLogsResult(serviceName) {
  const message = `${serviceName || "Service"} is missing a Windows PM2 process name for log collection`;

  return {
    ok: false,
    status: 409,
    data: {
      ok: false,
      code: "logs_unsupported_service",
      message,
      serviceName: serviceName || null,
      host: "windows",
      executor: "windows-local",
      manager: "pm2",
      processName: null,
      reason: "The Windows PM2 process name is missing for this service.",
      suggestedSetupHint: "Missing log route",
      logs: "",
    },
    error: message,
    executor: "windows-local",
  };
}

async function getServiceLogs(serviceInput, options = {}) {
  const serviceName = String(serviceInput?.serviceName || "").trim();
  const processName = String(serviceInput?.processName || serviceName).trim();

  if (!processName) {
    return unsupportedLogsResult(serviceName);
  }

  if ((options.dependencies?.platform || process.platform) !== "win32") {
    return logsUnavailableResult(serviceName, processName);
  }

  const timeoutMs = resolveTimeoutMs();
  const requestedLines = resolveLogLines(options.lines);
  const runPm2Command = options.dependencies?.runPm2 || runPm2;

  try {
    const execution = await runPm2Command(
      ["logs", processName, "--lines", String(requestedLines), "--nostream"],
      timeoutMs,
      1024 * 1024,
    );
    const rawLogs = [execution.stdout, execution.stderr].filter(Boolean).join("\n");
    const limitedLogs = limitOutput(rawLogs);

    return {
      ok: true,
      status: 200,
      data: {
        ok: true,
        code: "windows_logs_completed",
        message: `Fetched Windows PM2 logs for ${serviceName || processName}.`,
        serviceName: serviceName || null,
        host: "windows",
        executor: "windows-local",
        manager: "pm2",
        processName,
        requestedLines,
        logs: limitedLogs.value,
        logLength: limitedLogs.length,
        logsTruncated: limitedLogs.truncated,
        ...outputFields(execution.stdout, execution.stderr),
      },
      error: null,
      executor: "windows-local",
    };
  } catch (error) {
    const message = errorMessage(error, `${serviceName || processName} log collection failed through Windows PM2`);
    const pm2Unavailable = isPm2Unavailable(error, message);
    const rawLogs = [error.stdout, error.stderr].filter(Boolean).join("\n");
    const limitedLogs = limitOutput(rawLogs);

    return {
      ok: false,
      status: pm2Unavailable ? 503 : 500,
      data: {
        ok: false,
        code: pm2Unavailable ? "windows_pm2_unavailable" : "windows_logs_failed",
        message,
        serviceName: serviceName || null,
        host: "windows",
        executor: "windows-local",
        manager: "pm2",
        processName,
        requestedLines,
        logs: limitedLogs.value,
        logLength: limitedLogs.length,
        logsTruncated: limitedLogs.truncated,
        ...outputFields(error.stdout, error.stderr),
      },
      error: message,
      executor: "windows-local",
    };
  }
}

module.exports = {
  checkLocalPort,
  getServiceLogs,
  getPm2ProcessStatuses,
  getWindowsRuntimeSnapshot,
  verifyHttpUrl,
};
