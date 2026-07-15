import { observationId, type Observation } from "./observation.ts";

export type OperatorTimelineEntry = {
  id: string;
  type: Observation["kind"];
  subject: string;
  observedAt: string;
  source: Observation["source"];
  severity?: Observation["severity"];
  observationIds: string[];
};

function observedAtValue(observedAt: string): number | undefined {
  const value = Date.parse(observedAt);
  return Number.isNaN(value) ? undefined : value;
}

function compareTimelineEntries(left: OperatorTimelineEntry, right: OperatorTimelineEntry): number {
  const leftObservedAt = observedAtValue(left.observedAt);
  const rightObservedAt = observedAtValue(right.observedAt);
  if (leftObservedAt !== undefined && rightObservedAt !== undefined && leftObservedAt !== rightObservedAt) return rightObservedAt - leftObservedAt;
  if (leftObservedAt !== undefined && rightObservedAt === undefined) return -1;
  if (leftObservedAt === undefined && rightObservedAt !== undefined) return 1;
  return left.id.localeCompare(right.id);
}

/**
 * Produces a newest-first view of the observations available in this render.
 * It deliberately maps one entry to one observation: timeline history is not
 * reconstructed, and no proposal, approval, execution, or incident is implied.
 */
export function createOperatorTimeline(observations: Observation[]): OperatorTimelineEntry[] {
  return observations.map((observed) => {
    const id = observationId(observed);
    return {
      id: `observation:${id}`,
      type: observed.kind,
      subject: observed.subject,
      observedAt: observed.observedAt,
      source: observed.source,
      severity: observed.severity,
      observationIds: [id],
    };
  }).sort(compareTimelineEntries);
}
