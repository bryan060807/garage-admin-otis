const path = require("node:path");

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

function coerceClampedNumber(value, fallback, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, coerceNumber(value, fallback)));
}

function createConfig(environment = process.env) {
  const controlPlanePort = coerceNumber(environment.GARAGE_CONTROL_PLANE_PORT, 3011);
  const userProfile = environment.USERPROFILE || environment.HOME || "";
  const garageMemoryRoot =
    environment.GARAGE_MEMORY_ROOT ||
    path.join(userProfile, "aibry", "garage_admin_memory");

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
    actionProposalTtlMs: coerceClampedNumber(
      environment.ACTION_PROPOSAL_TTL_MS,
      30 * 60 * 1000,
      60 * 1000,
      24 * 60 * 60 * 1000,
    ),
    garageMemoryRoot,
    garageMemoryWorkerRoot:
      environment.GARAGE_MEMORY_WORKER_ROOT ||
      path.join(garageMemoryRoot, "garage_memory_workers"),
    garageMemoryCommand: environment.GARAGE_MEMORY_COMMAND || "garage-memory",
    memoryApplyTimeoutMs: coerceClampedNumber(
      environment.GARAGE_ADMIN_MEMORY_APPLY_TIMEOUT_MS,
      30_000,
      1_000,
      120_000,
    ),
    garageApiAuthToken: environment.GARAGE_API_AUTH_TOKEN || "",
    garageOperatorId: environment.GARAGE_OPERATOR_ID || "garage-operator",
    garageOperatorDisplayName: environment.GARAGE_OPERATOR_DISPLAY_NAME || "Garage Operator",
    garageUiOrigin: environment.GARAGE_UI_ORIGIN || "",
  };
}

module.exports = {
  ...createConfig(),
  createConfig,
};
