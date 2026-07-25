const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MAX_LOG_CHARS,
  collectInventoryHealthMismatches,
  healthSemantic,
  inventoryHealthDiagnostic,
  inventoryIdentitySemantic,
  logCompatibilitySemantic,
  logSafetyFindings,
  sanitizeDiagnosticText,
} = require("./parity-helpers");

test("inventory identity parity excludes transient health status but keeps evidence shape", () => {
  const base = {
    name: "garage-admin-v2",
    host: "windows",
    manager: "pm2",
    source: "runtime",
    warnings: [],
    lastErrorHints: [],
    classification: { kind: "application" },
    health: { status: "healthy", checks: { pm2: { status: "online" } } },
  };
  const otis = { ...base, health: { ...base.health, status: "degraded" } };

  assert.deepEqual(inventoryIdentitySemantic(otis), inventoryIdentitySemantic(base));
  assert.notDeepEqual(
    inventoryIdentitySemantic({ ...otis, classification: { role: "application" } }),
    inventoryIdentitySemantic(base),
  );
});

test("every common inventory health mismatch is collected", () => {
  const gav2ByName = new Map([
    ["matched", { name: "matched", health: { status: "healthy" } }],
    ["different", { name: "different", health: { status: "healthy" } }],
    ["missing", { name: "missing", health: { status: "degraded" } }],
  ]);
  const otisByName = new Map([
    ["matched", { name: "matched", health: { status: "healthy" } }],
    ["different", { name: "different", health: { status: "degraded" } }],
  ]);

  assert.deepEqual(
    collectInventoryHealthMismatches(gav2ByName, otisByName).map((item) => item.name),
    ["different"],
  );
});

test("direct health semantics ignore timestamps but retain contract differences", () => {
  const gav2 = {
    ok: true,
    serviceName: "garage-admin-v2",
    host: "windows",
    manager: "pm2",
    status: "healthy",
    checkedAt: "2026-07-25T00:00:00.000Z",
    verification: { method: "http", ok: true, status: 200, checkedAt: "earlier" },
  };
  const otis = {
    ...gav2,
    checkedAt: "2026-07-25T00:00:01.000Z",
    verification: { ...gav2.verification, checkedAt: "later" },
  };

  assert.deepEqual(healthSemantic(otis), healthSemantic(gav2));
  assert.notDeepEqual(healthSemantic({ ...otis, status: "degraded" }), healthSemantic(gav2));
});

test("log compatibility is strict only for the migration contract fields", () => {
  const gav2 = {
    ok: true,
    serviceName: "service",
    host: "windows",
    manager: "pm2",
    code: null,
    executor: "pm2",
    logs: "legacy logs",
  };
  const otis = {
    ...gav2,
    logs: "bounded logs",
    logsTruncated: false,
    preview: "preview",
  };

  assert.deepEqual(logCompatibilitySemantic(otis), logCompatibilitySemantic(gav2));
});

test("Otis log safety is blocking while GAv2 legacy gaps are diagnostic", () => {
  const gav2Body = { logs: "x".repeat(MAX_LOG_CHARS + 1) };
  const safeOtisBody = { logs: "x".repeat(MAX_LOG_CHARS), logsTruncated: true };
  const safeFindings = logSafetyFindings(gav2Body, safeOtisBody);

  assert.deepEqual(safeFindings.blockingDifferences, []);
  assert.deepEqual(safeFindings.legacyGaps, [
    `GAv2 logs are unbounded (${MAX_LOG_CHARS + 1} > ${MAX_LOG_CHARS})`,
    "GAv2 does not expose boolean logsTruncated metadata",
  ]);

  const unsafeFindings = logSafetyFindings(
    { logs: "bounded", logsTruncated: false },
    { logs: "x".repeat(MAX_LOG_CHARS + 1), logsTruncated: "yes" },
  );
  assert.deepEqual(unsafeFindings.legacyGaps, []);
  assert.equal(unsafeFindings.blockingDifferences.length, 2);
});

test("health diagnostics contain required evidence and redact sensitive content", () => {
  const mismatch = {
    name: "garage-admin-v2",
    gav2Status: "healthy",
    otisStatus: "degraded",
    gav2Service: {
      warnings: ["probe at https://user:password@example.test failed"],
      lastErrorHints: ["AUTH_TOKEN=secret-value"],
      runtime: { pm2: { status: "online", uptimeMs: 1000, restartCount: 2 } },
      health: { checks: { pm2: {}, http: {} } },
    },
    otisService: {
      warnings: [],
      lastErrorHints: ["Authorization: Bearer hidden-value"],
      runtime: { status: "online", uptime: 900, restarts: 1 },
      health: { checks: { pm2: {} } },
    },
  };

  const diagnostic = inventoryHealthDiagnostic(mismatch, "diagnostic-direct-health-match");
  const serialized = JSON.stringify(diagnostic);

  assert.equal(diagnostic.serviceName, "garage-admin-v2");
  assert.deepEqual(diagnostic.inventoryStatuses, { gav2: "healthy", otis: "degraded" });
  assert.deepEqual(diagnostic.pm2Status, { gav2: "online", otis: "online" });
  assert.deepEqual(diagnostic.uptime, { gav2: 1000, otis: 900 });
  assert.deepEqual(diagnostic.restartCount, { gav2: 2, otis: 1 });
  assert.deepEqual(diagnostic.healthCheckKeys, { gav2: ["http", "pm2"], otis: ["pm2"] });
  assert.doesNotMatch(serialized, /password@example|secret-value|hidden-value/);
  assert.match(serialized, /redacted-url|redacted-env|redacted-sensitive/);
});

test("diagnostic sanitization fingerprints URLs, headers, bearer tokens, and env values", () => {
  const sanitized = sanitizeDiagnosticText(
    "https://user:pass@example.test Authorization: Bearer abc.def HEADER_DATA=value",
  );

  assert.doesNotMatch(sanitized, /user:pass|abc\.def|HEADER_DATA=value/);
  assert.match(sanitized, /redacted-url/);
  assert.match(sanitized, /redacted-sensitive|redacted-bearer/);
  assert.match(sanitized, /redacted-env/);
});
