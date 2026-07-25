const assert = require("node:assert/strict");
const test = require("node:test");

const { run } = require("../src/diagnoseBridge");

test("bridge diagnostic exits zero and prints only its sanitized result on success", async () => {
  const output = [];
  const result = {
    ok: true,
    configured: true,
    endpoint: "https://bridge.example.test:8443",
    health: { ok: true, status: 200, durationMs: 12, errorCategory: null },
    discovery: {
      ok: true,
      status: 200,
      durationMs: 18,
      errorCategory: null,
      discoveryPath: "/admin/services",
    },
  };

  const exitCode = await run({
    client: { runBridgeDiagnostics: async () => result },
    write: (value) => output.push(value),
  });

  assert.equal(exitCode, 0);
  assert.deepEqual(JSON.parse(output.join("")), result);
});

test("bridge diagnostic exits nonzero with a structured sanitized failure", async () => {
  const output = [];
  const result = {
    ok: false,
    configured: false,
    endpoint: null,
    health: { ok: false, status: 503, durationMs: 0, errorCategory: "unconfigured" },
    discovery: {
      ok: false,
      status: 503,
      durationMs: 0,
      errorCategory: "unconfigured",
      discoveryPath: null,
    },
  };

  const exitCode = await run({
    client: { runBridgeDiagnostics: async () => result },
    write: (value) => output.push(value),
  });
  const serialized = output.join("");

  assert.equal(exitCode, 1);
  assert.deepEqual(JSON.parse(serialized), result);
  assert.doesNotMatch(serialized, /token|authorization|header|responseBody/i);
});