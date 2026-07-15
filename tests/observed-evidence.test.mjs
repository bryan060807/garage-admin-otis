import assert from "node:assert/strict";
import test from "node:test";
import { boundedLogLines, normalizeHealth, normalizeLogs, normalizeServiceInventory, previewInventory, previewLogs } from "../app/observed-evidence.ts";
import { buildOperatorContext } from "../app/operator-context.ts";

const live = { source: "live", observedAt: "2026-07-15T12:00:00.000Z" };

test("normalizes valid live inventory and health evidence", () => {
  const services = normalizeServiceInventory({ items: [{ name: "garage-admin-v2", displayName: "Garage Admin", host: "windows", health: { status: "healthy", readiness: "pass", latencyMs: 42, process: "online", port: 4010 }, dependencies: ["windows-garage-api"] }] }, live);
  assert.deepEqual(services?.[0].health, { ...live, status: "healthy", readiness: "pass", latency: "42 ms", process: "online", port: "4010" });
  assert.deepEqual(normalizeHealth({ status: "degraded", readiness: "fail" }, live)?.status, "degraded");
});

test("rejects malformed live responses so callers can use preview fallback", () => {
  assert.equal(normalizeServiceInventory({ items: [{ name: "NOT VALID" }] }, live), null);
  assert.equal(normalizeServiceInventory({ items: "not-an-array" }, live), null);
  assert.equal(normalizeHealth("not-an-object", live), null);
  assert.equal(normalizeLogs({ logs: { unexpected: true } }, live), null);
  assert.equal(previewInventory(live.observedAt)[0].health.status, "unavailable");
});

test("bounds logs to exactly the last twelve safe lines", () => {
  const lines = boundedLogLines(Array.from({ length: 15 }, (_, index) => `line-${index}`));
  assert.equal(lines.length, 12);
  assert.equal(lines[0], "line-3");
  assert.equal(lines[11], "line-14");
  assert.equal(boundedLogLines("one\ntwo").filter((line) => line === "unavailable — no observed log line").length, 10);
});

test("builds an observation-only context from healthy live evidence", () => {
  const services = normalizeServiceInventory({ items: [{ name: "garage-admin-v2", displayName: "Garage Admin", health: { status: "healthy", readiness: "pass" } }] }, live);
  const logs = normalizeLogs({ logs: ["ready"] }, live);
  const context = buildOperatorContext(services || [], "garage-admin-v2", logs || previewLogs(live.observedAt));
  assert.equal(context.source, "live");
  assert.equal(context.inventory.state, "available");
  assert.equal(context.selectedService.health.status, "healthy");
  assert.equal(context.logs.state, "available");
  assert.deepEqual(context.priorities, []);
});

test("derives degraded and unavailable priorities without inventing incidents", () => {
  const services = normalizeServiceInventory({ items: [
    { name: "zeta", displayName: "Zeta", health: { status: "degraded" } },
    { name: "alpha", displayName: "Alpha", health: { status: "blocked" } },
    { name: "beta", displayName: "Beta", health: { status: "unavailable" } },
  ] }, live) || [];
  const context = buildOperatorContext(services, "alpha", previewLogs(live.observedAt));
  assert.deepEqual(context.priorities.map((priority) => [priority.severity, priority.id]), [
    ["critical", "service:alpha:blocked"],
    ["attention", "service:zeta:degraded"],
    ["info", "logs:alpha:unavailable"],
    ["info", "service:beta:unavailable"],
  ]);
  assert.equal(context.selectedService.state, "available");
});

test("marks preview context unavailable and exposes concrete why evidence", () => {
  const observedAt = "2026-07-15T13:00:00.000Z";
  const context = buildOperatorContext(previewInventory(observedAt), "live-inventory-unavailable", previewLogs(observedAt));
  const inventoryPriority = context.priorities.find((priority) => priority.id === "inventory:unavailable");
  assert.equal(context.source, "preview");
  assert.equal(context.inventory.state, "unavailable");
  assert.equal(context.selectedService.state, "unavailable");
  assert.equal(context.logs.state, "unavailable");
  assert.deepEqual(inventoryPriority?.evidence, [{ label: "Service inventory", value: "preview / unavailable", source: "preview", observedAt }]);
});
