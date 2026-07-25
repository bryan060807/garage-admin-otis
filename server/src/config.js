const { loadRootEnvironment } = require("./envLoader");

loadRootEnvironment();

function coerceNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function coerceBoolean(value, fallback = false) {
  if (value == null || value === "") return fallback;
  return String(value).trim().toLowerCase() === "true";
}

function createConfig(environment = process.env) {
  const controlPlanePort = coerceNumber(environment.GARAGE_CONTROL_PLANE_PORT, 3011);

  return {
    host: environment.GARAGE_CONTROL_PLANE_HOST || "127.0.0.1",
    port: controlPlanePort,
    controlPlanePort,
    legacyGarageAdminV2Port: coerceNumber(environment.LEGACY_GARAGE_ADMIN_V2_PORT, 3010),
    bridgeBaseUrl: environment.ADMIN_BRIDGE_BASE_URL || "",
    bridgeToken: environment.ADMIN_BRIDGE_TOKEN || "",
    bridgeTimeoutMs: coerceNumber(environment.ADMIN_BRIDGE_TIMEOUT_MS, 10000),
    bridgeLocalFallbackEnabled: coerceBoolean(environment.ADMIN_BRIDGE_LOCAL_FALLBACK_ENABLED, false),
    bridgeLocalFallbackUrl: environment.ADMIN_BRIDGE_LOCAL_FALLBACK_URL || "http://127.0.0.1:4000",
    windowsExecutorTimeoutMs: coerceNumber(environment.WINDOWS_EXECUTOR_TIMEOUT_MS, 30000),
    windowsVerificationTimeoutMs: coerceNumber(environment.WINDOWS_VERIFICATION_TIMEOUT_MS, 5000),
    pm2MinHealthyUptimeSeconds: coerceNumber(environment.PM2_MIN_HEALTHY_UPTIME_SECONDS, 30),
    pm2FlappingRestartThreshold: coerceNumber(environment.PM2_FLAPPING_RESTART_THRESHOLD, 5),
    pm2HighRestartThreshold: coerceNumber(environment.PM2_HIGH_RESTART_THRESHOLD, 20),
  };
}

module.exports = {
  ...createConfig(),
  createConfig,
};
