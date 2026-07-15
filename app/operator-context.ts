import type { EvidenceSource, ObservedHealth, ObservedLogs, ObservedService } from "./observed-evidence.ts";
import type { Observation } from "./observation.ts";

export type EvidenceState = "available" | "unavailable";
export type PrioritySeverity = "info" | "attention" | "critical";

export type EvidenceInput = Observation<"priority-evidence", { label: string; value: string }>;

export type OperatorPriority = {
  id: string;
  severity: PrioritySeverity;
  title: string;
  summary: string;
  serviceName?: string;
  evidence: EvidenceInput[];
};

export type OperatorContext = {
  source: EvidenceSource;
  observedAt: string;
  inventory: {
    state: EvidenceState;
    source: EvidenceSource;
    observedAt: string;
    services: ObservedService[];
  };
  selectedService: {
    name: string;
    displayName: string;
    state: EvidenceState;
    health: ObservedHealth;
  };
  logs: {
    state: EvidenceState;
    source: EvidenceSource;
    observedAt: string;
    lines: string[];
  };
  priorities: OperatorPriority[];
};

const severityRank: Record<PrioritySeverity, number> = { critical: 0, attention: 1, info: 2 };
const unavailableLogLine = "unavailable — no observed log line";

function evidence(label: string, value: string, observed: Observation): EvidenceInput {
  return { subject: observed.subject, kind: "priority-evidence", source: observed.source, observedAt: observed.observedAt, severity: observed.severity, metadata: { label, value } };
}

function stateForHealth(health: ObservedHealth): EvidenceState {
  return health.observation.source !== "live" || health.observation.severity === "unavailable" ? "unavailable" : "available";
}

function priorityForService(service: ObservedService): OperatorPriority | null {
  const health = service.health;
  const status = health.observation.severity || health.status;
  const serviceEvidence = evidence("Observed health", `${service.displayName}: ${status}`, health.observation);
  if (status === "blocked") {
    return { id: `service:${service.name}:blocked`, severity: "critical", title: `${service.displayName} is blocked`, summary: "Blocked health was observed in the current service inventory.", serviceName: service.name, evidence: [serviceEvidence] };
  }
  if (status === "degraded" || status === "watch") {
    return { id: `service:${service.name}:${status}`, severity: "attention", title: `${service.displayName} is ${status}`, summary: `${status === "watch" ? "Affected" : "Degraded"} health was observed in the current service inventory.`, serviceName: service.name, evidence: [serviceEvidence] };
  }
  if (status === "unavailable") {
    return { id: `service:${service.name}:unavailable`, severity: "info", title: `${service.displayName} health is unavailable`, summary: "No usable health state was observed for this service.", serviceName: service.name, evidence: [serviceEvidence] };
  }
  return null;
}

function sortPriorities(priorities: OperatorPriority[]): OperatorPriority[] {
  return [...priorities].sort((left, right) =>
    severityRank[left.severity] - severityRank[right.severity]
    || (left.serviceName || "").localeCompare(right.serviceName || "")
    || left.id.localeCompare(right.id),
  );
}

export function buildOperatorContext(services: ObservedService[], selectedName: string, logs: ObservedLogs): OperatorContext {
  const selected = services.find((service) => service.name === selectedName) || services[0];
  const inventorySource: EvidenceSource = services[0]?.observation.source || "unavailable";
  const inventoryObservedAt = services[0]?.observation.observedAt || "unavailable";
  const inventoryState: EvidenceState = inventorySource === "live" ? "available" : "unavailable";
  const logState: EvidenceState = logs.observation.source !== "live" || logs.lines.every((line) => line === unavailableLogLine) ? "unavailable" : "available";
  const priorities = services.flatMap((service) => {
    const priority = priorityForService(service);
    return priority ? [priority] : [];
  });

  if (inventoryState === "unavailable") {
    priorities.push({
      id: "inventory:unavailable",
      severity: "info",
      title: "Live service inventory is unavailable",
      summary: inventorySource === "preview" ? "Preview inventory is displayed and is not live operational evidence." : "No usable service inventory was observed.",
      evidence: [evidence("Service inventory", `${inventorySource} / unavailable`, services[0]?.observation || { subject: "service-inventory", kind: "service-inventory", source: "unavailable", observedAt: "unavailable", severity: "unavailable", metadata: {} })],
    });
  }
  if (selected && logState === "unavailable") {
    priorities.push({
      id: `logs:${selected.name}:unavailable`,
      severity: "info",
      title: `Bounded logs are unavailable for ${selected.displayName}`,
      summary: "No live bounded log evidence is attached to the selected service.",
      serviceName: selected.name,
      evidence: [evidence("Bounded logs", "unavailable", logs.observation)],
    });
  }

  const fallbackHealth: ObservedHealth = { source: "unavailable", observedAt: "unavailable", status: "unavailable", readiness: "unavailable", latency: "unavailable", process: "unavailable", port: "unavailable", observation: { subject: "service", kind: "service-health", source: "unavailable", observedAt: "unavailable", severity: "unavailable", metadata: { readiness: "unavailable", latency: "unavailable", process: "unavailable", port: "unavailable" } } };
  const selectedHealth = selected?.health || fallbackHealth;
  return {
    source: inventorySource,
    observedAt: inventoryObservedAt,
    inventory: { state: inventoryState, source: inventorySource, observedAt: inventoryObservedAt, services },
    selectedService: {
      name: selected?.name || "unavailable",
      displayName: selected?.displayName || "Selected service unavailable",
      state: stateForHealth(selectedHealth),
      health: selectedHealth,
    },
    logs: { state: logState, source: logs.observation.source, observedAt: logs.observation.observedAt, lines: logs.lines },
    priorities: sortPriorities(priorities),
  };
}
