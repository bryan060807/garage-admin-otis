import type { ObservedLogs, ObservedService } from "./observed-evidence.ts";
import { observationId, type Observation } from "./observation.ts";
import type { OperatorContext, OperatorPriority } from "./operator-context.ts";
import { createOperatorTimeline, type OperatorTimelineEntry } from "./operator-timeline.ts";

export type ObservationInspectorSnapshot = {
  observations: Observation[];
  timeline: OperatorTimelineEntry[];
  groups: {
    bySubject: Array<{ value: string; count: number }>;
    byKind: Array<{ value: string; count: number }>;
    bySource: Array<{ value: string; count: number }>;
    byObservedAt: Array<{ value: string; count: number }>;
  };
  operatorContext: OperatorContext;
  contextSummary: {
    source: OperatorContext["source"];
    observedAt: string;
    inventoryState: OperatorContext["inventory"]["state"];
    selectedService: string;
    selectedServiceState: OperatorContext["selectedService"]["state"];
    logsState: OperatorContext["logs"]["state"];
  };
  priorities: Array<{
    id: string;
    severity: OperatorPriority["severity"];
    title: string;
    evidence: Array<{
      label: string;
      value: string;
      observationKeys: string[];
    }>;
  }>;
};

export function isObservationInspectorEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development";
}

export function observationKey(observed: Pick<Observation, "subject" | "kind" | "source" | "observedAt">): string {
  return observationId(observed);
}

function compareObservations(left: Observation, right: Observation): number {
  return observationKey(left).localeCompare(observationKey(right));
}

function countBy(values: string[]): Array<{ value: string; count: number }> {
  const counts = values.reduce<Map<string, number>>((result, value) => result.set(value, (result.get(value) || 0) + 1), new Map());
  return [...counts.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([value, count]) => ({ value, count }));
}

function sourceKindForEvidenceLabel(label: string): Observation["kind"] | undefined {
  return {
    "Observed health": "service-health",
    "Service inventory": "service-inventory",
    "Bounded logs": "bounded-logs",
  }[label];
}

export function sharedObservations(services: ObservedService[], logs: ObservedLogs): Observation[] {
  return [
    ...services.flatMap((service) => [service.observation, service.health.observation]),
    logs.observation,
  ].sort(compareObservations);
}

export function createObservationInspectorSnapshot(
  services: ObservedService[],
  logs: ObservedLogs,
  context: OperatorContext,
): ObservationInspectorSnapshot {
  const observations = sharedObservations(services, logs);
  return {
    observations,
    timeline: createOperatorTimeline(observations),
    groups: {
      bySubject: countBy(observations.map((observed) => observed.subject)),
      byKind: countBy(observations.map((observed) => observed.kind)),
      bySource: countBy(observations.map((observed) => observed.source)),
      byObservedAt: countBy(observations.map((observed) => observed.observedAt)),
    },
    operatorContext: context,
    contextSummary: {
      source: context.source,
      observedAt: context.observedAt,
      inventoryState: context.inventory.state,
      selectedService: context.selectedService.name,
      selectedServiceState: context.selectedService.state,
      logsState: context.logs.state,
    },
    priorities: context.priorities.map((priority) => ({
      id: priority.id,
      severity: priority.severity,
      title: priority.title,
      evidence: priority.evidence.map((input) => ({
        label: input.metadata.label,
        value: input.metadata.value,
        observationKeys: observations
          .filter((observed) => observed.kind === sourceKindForEvidenceLabel(input.metadata.label) && observed.subject === input.subject && observed.source === input.source && observed.observedAt === input.observedAt)
          .map(observationKey),
      })),
    })),
  };
}
