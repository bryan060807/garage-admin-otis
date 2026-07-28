import { observation, type Observation, type ObservationSource } from "./observation.ts";

export type EvidenceSource = ObservationSource;
export type Condition = "healthy" | "watch" | "degraded" | "blocked" | "unavailable";

export type EvidenceMetadata = {
  source: EvidenceSource;
  observedAt: string;
};

export type ObservedHealth = EvidenceMetadata & {
  observation: Observation<"service-health", HealthMetadata>;
  status: Condition;
  readiness: string;
  latency: string;
  process: string;
  port: string;
};

export type HealthMetadata = {
  readiness: string;
  latency: string;
  process: string;
  port: string;
};

export type ObservedService = EvidenceMetadata & {
  observation: Observation<"service-inventory", ServiceMetadata>;
  name: string;
  displayName: string;
  host: "windows" | "fedora";
  dependencies: string[];
  activity?: string;
  runtime?: { status?: string; restarts?: number; uptime?: string };
  capabilities: {
    restart: {
      supported: boolean;
      reason: string | null;
    };
  };
  health: ObservedHealth;
};

export type ServiceMetadata = {
  displayName: string;
  host: "windows" | "fedora";
  dependencies: string[];
  activity?: string;
};

export type ObservedLogs = EvidenceMetadata & {
  observation: Observation<"bounded-logs", LogsMetadata>;
  lines: string[];
  serviceName?: string;
};

export type LogsMetadata = { lineCount: number };

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const LOG_LINE_COUNT = 12;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function condition(value: unknown): Condition {
  const raw = text(value)?.toLowerCase() || "";
  if (/down|error|fail|offline|stopped|blocked/.test(raw)) return "blocked";
  if (/degraded|warning|warn/.test(raw)) return "degraded";
  if (/watch|affected/.test(raw)) return "watch";
  if (/healthy|ok|pass|online|ready/.test(raw)) return "healthy";
  return "unavailable";
}

export function boundedLogLines(value: unknown): string[] {
  const raw = Array.isArray(value) ? value.filter((line): line is string => typeof line === "string") : typeof value === "string" ? value.split(/\r?\n/) : [];
  const lines = raw.map((line) => line.slice(0, 500)).filter(Boolean).slice(-LOG_LINE_COUNT);
  return Array.from({ length: LOG_LINE_COUNT }, (_, index) => lines[index - (LOG_LINE_COUNT - lines.length)] || "unavailable — no observed log line");
}

export function normalizeLogs(value: unknown, metadata: EvidenceMetadata, subject = "service-logs"): ObservedLogs | null {
  const item = record(value);
  if (!item || (typeof item.logs !== "string" && !Array.isArray(item.logs))) return null;
  const lines = boundedLogLines(item.logs);
  return { ...metadata, observation: observation({ subject, kind: "bounded-logs", ...metadata, metadata: { lineCount: lines.filter((line) => line !== "unavailable — no observed log line").length } }), lines };
}

export function normalizeHealth(value: unknown, metadata: EvidenceMetadata, subject = "service"): ObservedHealth | null {
  const item = record(value);
  if (!item) return null;
  const runtime = record(item.runtime);
  const nestedHealth = record(item.health);
  const status = condition(item.status ?? nestedHealth?.status ?? runtime?.status);
  const latencyMs = typeof item.latencyMs === "number" && Number.isFinite(item.latencyMs) ? `${item.latencyMs} ms` : text(item.latency);
  const normalized: HealthMetadata = {
    readiness: text(item.readiness) || text(nestedHealth?.readiness) || (status === "unavailable" ? "unavailable" : status.toUpperCase()),
    latency: latencyMs || "unavailable",
    process: text(item.process) || text(runtime?.status) || "unavailable",
    port: typeof item.port === "number" || typeof item.port === "string" ? String(item.port) : "unavailable",
  };
  return {
    ...metadata,
    status,
    observation: observation({ subject, kind: "service-health", ...metadata, severity: status, metadata: normalized }),
    ...normalized,
  };
}

export function normalizeServiceInventory(value: unknown, metadata: EvidenceMetadata): ObservedService[] | null {
  const root = record(value);
  const items = Array.isArray(root?.items) ? root.items : Array.isArray(value) ? value : null;
  if (!items?.length) return null;
  const services = items.flatMap((value) => {
    const item = record(value);
    const name = text(item?.name);
    if (!item || !name || !SERVICE_NAME.test(name)) return [];
    const runtime = record(item.runtime);
    const capabilities = record(item.capabilities);
    const restart = record(capabilities?.restart);
    const health = normalizeHealth(item.health || item, metadata, name);
    if (!health) return [];
    const displayName = text(item.displayName) || name;
    const host = item.host === "fedora" ? "fedora" as const : "windows" as const;
    const dependencies = Array.isArray(item.dependencies) ? item.dependencies.filter((dependency): dependency is string => typeof dependency === "string" && SERVICE_NAME.test(dependency)) : [];
    const activity = text(item.activity);
    return [{
      ...metadata,
      name,
      displayName,
      host,
      dependencies,
      activity,
      observation: observation({ subject: name, kind: "service-inventory", ...metadata, severity: health.status, metadata: { displayName, host, dependencies, activity } }),
      runtime: runtime ? { status: text(runtime.status), restarts: typeof runtime.restarts === "number" ? runtime.restarts : undefined, uptime: text(runtime.uptime) } : undefined,
      capabilities: {
        restart: {
          supported: restart?.supported === true,
          reason: text(restart?.reason) || null,
        },
      },
      health,
    }];
  });
  return services.length ? services : null;
}

export function previewInventory(observedAt: string): ObservedService[] {
  const metadata: EvidenceMetadata = { source: "preview", observedAt };
  const name = "live-inventory-unavailable";
  const healthMetadata: HealthMetadata = { readiness: "unavailable", latency: "unavailable", process: "unavailable", port: "unavailable" };
  const health: ObservedHealth = { ...metadata, status: "unavailable", observation: observation({ subject: name, kind: "service-health", ...metadata, severity: "unavailable", metadata: healthMetadata }), ...healthMetadata };
  const displayName = "Live inventory unavailable";
  const host = "windows" as const;
  const dependencies: string[] = [];
  const activity = "Preview fallback — no live observation";
  return [{ ...metadata, name, displayName, host, dependencies, activity, observation: observation({ subject: name, kind: "service-inventory", ...metadata, severity: "unavailable", metadata: { displayName, host, dependencies, activity } }), capabilities: { restart: { supported: false, reason: "Restart proposals require live trusted inventory." } }, health }];
}

export function previewLogs(observedAt: string, subject = "service-logs"): ObservedLogs {
  const source: EvidenceSource = "preview";
  const lines = boundedLogLines([]);
  return { source, observedAt, observation: observation({ subject, kind: "bounded-logs", source, observedAt, severity: "unavailable", metadata: { lineCount: 0 } }), lines };
}

export function createBriefing(services: ObservedService[]) {
  const source = services[0]?.source || "preview";
  const observedAt = services[0]?.observedAt || "unavailable";
  if (source === "preview") {
    return { state: "PREVIEW / UNAVAILABLE", fact: "Live service inventory is unavailable. Preview values are not live operational evidence.", recommendation: "Inspect the shift after the authenticated Garage API bridge is available." };
  }
  const counts = services.reduce<Record<Condition, number>>((total, service) => ({ ...total, [service.health.status]: total[service.health.status] + 1 }), { healthy: 0, watch: 0, degraded: 0, blocked: 0, unavailable: 0 });
  const reported = ["healthy", "watch", "degraded", "blocked"].filter((status) => counts[status as Condition]).map((status) => `${counts[status as Condition]} ${status}`).join(", ");
  return { state: "LIVE OBSERVED", fact: `Observed ${services.length} service${services.length === 1 ? "" : "s"} at ${observedAt}: ${reported || "no health status reported"}${counts.unavailable ? `; ${counts.unavailable} unavailable` : ""}.`, recommendation: "Review the selected service's observed health and bounded logs before proposing any action." };
}
