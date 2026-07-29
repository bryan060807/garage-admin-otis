const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { createConfig } = require("../src/config");

test("action proposal configuration has safe defaults and TTL clamps", () => {
  const defaults = createConfig({});
  assert.equal(defaults.actionProposalTtlMs, 1_800_000);
  assert.equal(defaults.garageApiAuthToken, "");
  assert.equal(defaults.garageOperatorId, "garage-operator");
  assert.equal(defaults.garageOperatorDisplayName, "Garage Operator");

  assert.equal(createConfig({ ACTION_PROPOSAL_TTL_MS: "1" }).actionProposalTtlMs, 60_000);
  assert.equal(createConfig({ ACTION_PROPOSAL_TTL_MS: "999999999" }).actionProposalTtlMs, 86_400_000);
});

test("memory proposal configuration uses the Garage memory defaults and bounded apply timeout", () => {
  const defaults = createConfig({ USERPROFILE: "C:\\Users\\operator" });
  const memoryRoot = path.join("C:\\Users\\operator", "aibry", "garage_admin_memory");
  assert.equal(defaults.garageMemoryRoot, memoryRoot);
  assert.equal(defaults.garageMemoryWorkerRoot, path.join(memoryRoot, "garage_memory_workers"));
  assert.equal(defaults.garageMemoryCommand, "garage-memory");
  assert.equal(defaults.memoryApplyTimeoutMs, 30_000);

  assert.equal(createConfig({ GARAGE_ADMIN_MEMORY_APPLY_TIMEOUT_MS: "1" }).memoryApplyTimeoutMs, 1_000);
  assert.equal(createConfig({ GARAGE_ADMIN_MEMORY_APPLY_TIMEOUT_MS: "999999999" }).memoryApplyTimeoutMs, 120_000);
});
