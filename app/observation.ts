export type ObservationSource = "live" | "preview" | "unavailable";
export type ObservationSeverity = "healthy" | "watch" | "degraded" | "blocked" | "unavailable";

/**
 * The internal record for a fact observed by the operator workspace.
 *
 * `metadata` holds the normalized, kind-specific details. It deliberately
 * contains no inferred incident, action, or authorization state.
 */
export type Observation<
  Kind extends string = string,
  Metadata extends Record<string, unknown> = Record<string, unknown>,
> = {
  subject: string;
  kind: Kind;
  source: ObservationSource;
  observedAt: string;
  severity?: ObservationSeverity;
  metadata: Metadata;
};

export function observation<
  Kind extends string,
  Metadata extends Record<string, unknown>,
>(input: Observation<Kind, Metadata>): Observation<Kind, Metadata> {
  return input;
}

export function observationId(observed: Pick<Observation, "subject" | "kind" | "source" | "observedAt">): string {
  return [observed.subject, observed.kind, observed.source, observed.observedAt].join("|");
}
