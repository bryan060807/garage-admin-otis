export type EvidenceSource = "live" | "preview";
export type Condition = "healthy" | "watch" | "degraded" | "blocked" | "unavailable";

export type EvidenceMetadata = {
  source: EvidenceSource;
  observedAt: string;
};

export type ObservedHealth = EvidenceMetadata & {
  status: Condition;
  readiness: string;
  latency: string;
  process: string;
  port: string;
};

export type ObservedService = EvidenceMetadata & {
  name: string;
  displayName: string;
  host: "windows" | "fedora";
  dependencies: string[];
  activity?: string;
  runtime?: { status?: string; restarts?: number; uptime?: string };
  health: ObservedHealth;
};

export type ObservedLogs = EvidenceMetadata & { lines: string[]; serviceName?: string };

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

export function normalizeLogs(value: unknown, metadata: EvidenceMetadata): ObservedLogs | null {
  const item = record(value);
  if (!item || (typeof item.logs !== "string" && !Array.isArray(item.logs))) return null;
  return { ...metadata, lines: boundedLogLines(item.logs) };
}

export function normalizeHealth(value: unknown, metadata: EvidenceMetadata): ObservedHealth | null {
  const item = record(value);
  if (!item) return null;
  const runtime = record(item.runtime);
  const nestedHealth = record(item.health);
  const status = condition(item.status ?? nestedHealth?.status ?? runtime?.status);
  const latencyMs = typeof item.latencyMs === "number" && Number.isFinite(item.latencyMs) ? `${item.latencyMs} ms` : text(item.latency);
  return {
    ...metadata,
    status,
    readiness: text(item.readiness) || text(nestedHealth?.readiness) || (status === "unavailable" ? "unavailable" : status.toUpperCase()),
    latency: latencyMs || "unavailable",
    process: text(item.process) || text(runtime?.status) || "unavailable",
    port: typeof item.port === "number" || typeof item.port === "string" ? String(item.port) : "unavailable",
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
    const health = normalizeHealth(item.health || item, metadata);
    if (!health) return [];
    return [{
      ...metadata,
      name,
      displayName: text(item.displayName) || name,
      host: item.host === "fedora" ? "fedora" as const : "windows" as const,
      dependencies: Array.isArray(item.dependencies) ? item.dependencies.filter((dependency): dependency is string => typeof dependency === "string" && SERVICE_NAME.test(dependency)) : [],
      activity: text(item.activity),
      runtime: runtime ? { status: text(runtime.status), restarts: typeof runtime.restarts === "number" ? runtime.restarts : undefined, uptime: text(runtime.uptime) } : undefined,
      health,
    }];
  });
  return services.length ? services : null;
}

export function previewInventory(observedAt: string): ObservedService[] {
  const metadata: EvidenceMetadata = { source: "preview", observedAt };
  const health: ObservedHealth = { ...metadata, status: "unavailable", readiness: "unavailable", latency: "unavailable", process: "unavailable", port: "unavailable" };
  return [{ ...metadata, name: "live-inventory-unavailable", displayName: "Live inventory unavailable", host: "windows", dependencies: [], activity: "Preview fallback — no live observation", health }];
}

export function previewLogs(observedAt: string): ObservedLogs {
  return { source: "preview", observedAt, lines: boundedLogLines([]) };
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
