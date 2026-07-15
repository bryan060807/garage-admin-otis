import assert from "node:assert/strict";
import test from "node:test";
import { normalizeLogs, normalizeServiceInventory } from "../app/observed-evidence.ts";
import { buildOperatorContext } from "../app/operator-context.ts";
import { createObservationInspectorSnapshot, isObservationInspectorEnabled } from "../app/observation-inspector.ts";

const live = { source: "live", observedAt: "2026-07-15T12:00:00.000Z" };

function snapshot() {
  const services = normalizeServiceInventory({ items: [
    { name: "zeta", displayName: "Zeta", health: { status: "degraded" } },
    { name: "alpha", displayName: "Alpha", health: { status: "blocked" } },
  ] }, live) || [];
  const logs = normalizeLogs({ logs: ["ready"] }, live, "alpha");
  assert.ok(logs);
  const context = buildOperatorContext(services, "alpha", logs);
  return createObservationInspectorSnapshot(services, logs, context);
}

test("creates a deterministic compact observation snapshot", () => {
  assert.deepEqual(snapshot(), snapshot());
  assert.deepEqual(snapshot().groups.bySubject, [{ value: "alpha", count: 3 }, { value: "zeta", count: 2 }]);
  assert.deepEqual(snapshot().groups.byKind, [{ value: "bounded-logs", count: 1 }, { value: "service-health", count: 2 }, { value: "service-inventory", count: 2 }]);
});

test("keeps the inspector hidden outside development mode", () => {
  assert.equal(isObservationInspectorEnabled("production"), false);
  assert.equal(isObservationInspectorEnabled(undefined), false);
  assert.equal(isObservationInspectorEnabled("development"), true);
});

test("links each Why entry back to its shared observation", () => {
  const blocked = snapshot().priorities.find((priority) => priority.id === "service:alpha:blocked");
  assert.deepEqual(blocked?.evidence, [{
    label: "Observed health",
    value: "Alpha: blocked",
    observationKeys: ["alpha|service-health|live|2026-07-15T12:00:00.000Z"],
  }]);
});

test("exposes timeline entries with the same trace ids used by Why", () => {
  const current = snapshot();
  const whyObservationId = current.priorities.find((priority) => priority.id === "service:alpha:blocked")?.evidence[0]?.observationKeys[0];
  assert.ok(whyObservationId);
  assert.ok(current.timeline.some((entry) => entry.observationIds.includes(whyObservationId)));
});
