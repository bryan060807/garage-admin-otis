import assert from "node:assert/strict";
import test from "node:test";
import { boundedLogLines, normalizeHealth, normalizeLogs, normalizeServiceInventory, previewInventory } from "../app/observed-evidence.ts";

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
