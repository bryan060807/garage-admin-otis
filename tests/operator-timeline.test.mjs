import assert from "node:assert/strict";
import test from "node:test";
import { createOperatorTimeline } from "../app/operator-timeline.ts";
import { observation } from "../app/observation.ts";

const observed = (input) => observation({ metadata: {}, ...input });

test("orders timeline entries newest first with a deterministic equal-timestamp tie break", () => {
  const entries = createOperatorTimeline([
    observed({ subject: "zeta", kind: "service-health", source: "live", observedAt: "2026-07-15T11:00:00.000Z", severity: "healthy" }),
    observed({ subject: "alpha", kind: "service-inventory", source: "preview", observedAt: "2026-07-15T12:00:00.000Z", severity: "watch" }),
    observed({ subject: "beta", kind: "bounded-logs", source: "live", observedAt: "2026-07-15T12:00:00.000Z" }),
  ]);
  assert.deepEqual(entries.map((entry) => entry.subject), ["alpha", "beta", "zeta"]);
  assert.deepEqual(createOperatorTimeline([...entries].reverse().map((entry) => observed({ subject: entry.subject, kind: entry.type, source: entry.source, observedAt: entry.observedAt, severity: entry.severity }))), entries);
});

test("keeps unavailable observations explicit and after dated evidence", () => {
  const entries = createOperatorTimeline([
    observed({ subject: "unavailable-service", kind: "service-health", source: "unavailable", observedAt: "unavailable", severity: "unavailable" }),
    observed({ subject: "live-service", kind: "service-health", source: "live", observedAt: "2026-07-15T12:00:00.000Z", severity: "healthy" }),
  ]);
  assert.deepEqual(entries.map((entry) => [entry.subject, entry.source, entry.severity]), [["live-service", "live", "healthy"], ["unavailable-service", "unavailable", "unavailable"]]);
});

test("returns an empty timeline when no observations are supplied", () => {
  assert.deepEqual(createOperatorTimeline([]), []);
});

test("uses the same observation id format as the Why trace", () => {
  const observationId = "alpha|service-health|live|2026-07-15T12:00:00.000Z";
  const entries = createOperatorTimeline([observed({ subject: "alpha", kind: "service-health", source: "live", observedAt: "2026-07-15T12:00:00.000Z", severity: "blocked" })]);
  assert.deepEqual(entries[0].observationIds, [observationId]);
});
