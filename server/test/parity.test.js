const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MAX_LOG_CHARS,
  collectInventoryHealthMismatches,
  healthSemantic,
  inventoryHealthDiagnostic,
  inventoryIdentitySemantic,
  inventoryItems,
  logCompatibilitySemantic,
  logSafetyFindings,
  sanitizeDiagnosticText,
  supportsHealthChecks,
} = require("./parity-helpers");

const ENABLED = process.env.GARAGE_CONTROL_PLANE_PARITY_TESTS === "true";
const GAV2_BASE_URL = "http://127.0.0.1:3010";
const OTIS_BASE_URL = "http://127.0.0.1:3011";
const INTENTIONAL_OTIS_ONLY_SERVICES = new Set(["garage-admin-otis-control-plane"]);

async function fetchJson(baseUrl, pathname, endpointLabel) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(45000),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    assert.fail(`${endpointLabel} returned non-JSON content with status ${response.status}`);
  }
  return { status: response.status, body };
}

test("live GAv2 and Otis read-only control planes retain semantic parity", { skip: !ENABLED }, async (t) => {
  const [gav2Inventory, otisInventory] = await Promise.all([
    fetchJson(GAV2_BASE_URL, "/api/services", "GAv2 inventory"),
    fetchJson(OTIS_BASE_URL, "/services", "Otis inventory"),
  ]);

  assert.equal(gav2Inventory.status, 200);
  assert.equal(otisInventory.status, 200);

  const gav2Items = inventoryItems(gav2Inventory.body);
  const otisItems = inventoryItems(otisInventory.body);
  assert.ok(gav2Items.length > 0, "GAv2 returned no inventory items");
  assert.ok(otisItems.length > 0, "Otis returned no inventory items");

  const gav2ByName = new Map(gav2Items.map((item) => [item.name, item]));
  const otisByName = new Map(otisItems.map((item) => [item.name, item]));
  const missingFromOtis = gav2Items.filter((item) => !otisByName.has(item.name));
  const intentionalOtisOnly = otisItems.filter((item) => INTENTIONAL_OTIS_ONLY_SERVICES.has(item.name));
  const missingFromGav2 = otisItems.filter(
    (item) => !gav2ByName.has(item.name) && !INTENTIONAL_OTIS_ONLY_SERVICES.has(item.name),
  );
  const sharedOtisNames = otisItems
    .filter((item) => !INTENTIONAL_OTIS_ONLY_SERVICES.has(item.name))
    .map((item) => item.name)
    .sort();

  const blockingDifferences = [];
  const legacyGaps = [];
  const recordDifference = (label, actual, expected) => {
    try {
      assert.deepEqual(actual, expected);
      return false;
    } catch (error) {
      blockingDifferences.push(label);
      t.diagnostic(`${label}: ${error.message}`);
      return true;
    }
  };

  t.diagnostic(`GAv2 inventory count: ${gav2Items.length}`);
  t.diagnostic(`Otis inventory count: ${otisItems.length}`);
  t.diagnostic(`Intentional Otis-only services: ${intentionalOtisOnly.map((item) => item.name).join(", ") || "none"}`);
  recordDifference(
    "Inventory service presence differs",
    sharedOtisNames,
    gav2Items.map((item) => item.name).sort(),
  );
  recordDifference(
    "Services missing from Otis",
    missingFromOtis.map((item) => item.name),
    [],
  );
  recordDifference(
    "Services missing from GAv2",
    missingFromGav2.map((item) => item.name),
    [],
  );

  const legacyGarageAdmin = otisByName.get("garage-admin-v2");
  const otisControlPlane = otisByName.get("garage-admin-otis-control-plane");
  recordDifference("Otis-only control-plane identity is missing", Boolean(otisControlPlane), true);

  if (legacyGarageAdmin) {
    const legacyWarnings = Array.isArray(legacyGarageAdmin.warnings)
      ? legacyGarageAdmin.warnings
      : Array.isArray(legacyGarageAdmin.health?.warnings)
        ? legacyGarageAdmin.health.warnings
        : [];
    recordDifference("Legacy GAv2 inventory port differs", legacyGarageAdmin.inventory?.localPort, 3010);
    recordDifference("Legacy GAv2 live port evidence differs", legacyGarageAdmin.health?.checks?.localPort?.port, 3010);
    recordDifference(
      "Legacy GAv2 port owner does not match its PM2 PID",
      legacyGarageAdmin.health?.checks?.localPort?.ownerMatchesPm2Pid,
      true,
    );
    recordDifference(
      "Legacy GAv2 retains the false Otis port-owner warning",
      legacyWarnings.filter((warning) => /Port 3011 .*not the PM2 PID/i.test(String(warning))),
      [],
    );
  }

  if (otisControlPlane) {
    const ownerPid = otisControlPlane.health?.checks?.localPort?.ownerPid;
    recordDifference(
      "Otis control-plane inventory identity differs",
      {
        manager: otisControlPlane.manager,
        port: otisControlPlane.inventory?.localPort,
        groupKey: otisControlPlane.classification?.groupKey,
        type: otisControlPlane.classification?.type,
      },
      {
        manager: "node",
        port: 3011,
        groupKey: "admin",
        type: "Control Plane",
      },
    );
    recordDifference(
      "Otis control-plane port owner PID evidence differs",
      Number.isInteger(ownerPid) && ownerPid === otisControlPlane.pid,
      true,
    );
  }

  for (const [name, gav2Service] of gav2ByName) {
    const otisService = otisByName.get(name);
    if (!otisService) continue;
    recordDifference(
      `Inventory identity/evidence parity failed for ${name}`,
      inventoryIdentitySemantic(otisService),
      inventoryIdentitySemantic(gav2Service),
    );
  }

  const healthMismatches = collectInventoryHealthMismatches(gav2ByName, otisByName);
  const checkedHealthServices = new Set();
  t.diagnostic(`Inventory health-status mismatches: ${healthMismatches.length}`);

  for (const mismatch of healthMismatches) {
    const { name, gav2Service, otisService } = mismatch;
    if (!supportsHealthChecks(gav2Service) && !supportsHealthChecks(otisService)) {
      blockingDifferences.push(
        `Inventory health mismatch for ${name} cannot be reconciled because health checks are unsupported`,
      );
      t.diagnostic(
        `Inventory health diagnostic: ${JSON.stringify(
          inventoryHealthDiagnostic(mismatch, "blocking-health-check-unsupported"),
        )}`,
      );
      continue;
    }

    checkedHealthServices.add(name);
    const encodedService = encodeURIComponent(name);
    const [gav2Health, otisHealth] = await Promise.all([
      fetchJson(
        GAV2_BASE_URL,
        `/api/services/${encodedService}/health`,
        `GAv2 direct health for ${sanitizeDiagnosticText(name)}`,
      ),
      fetchJson(
        OTIS_BASE_URL,
        `/services/${encodedService}/health`,
        `Otis direct health for ${sanitizeDiagnosticText(name)}`,
      ),
    ]);
    const statusDiffers = recordDifference(
      `Health HTTP status differs for ${name}`,
      otisHealth.status,
      gav2Health.status,
    );
    const semanticDiffers = recordDifference(
      `Health parity failed for ${name}`,
      healthSemantic(otisHealth.body),
      healthSemantic(gav2Health.body),
    );
    const resolution =
      statusDiffers || semanticDiffers
        ? "blocking-direct-health-difference"
        : "diagnostic-direct-health-match";
    t.diagnostic(
      `Inventory health diagnostic: ${JSON.stringify(
        inventoryHealthDiagnostic(mismatch, resolution),
      )}`,
    );
  }

  const sampledHealthService = gav2Items.find((item) =>
    item.host === "windows" &&
    otisByName.has(item.name) &&
    supportsHealthChecks(item) &&
    !checkedHealthServices.has(item.name),
  );
  if (sampledHealthService) {
    const encodedService = encodeURIComponent(sampledHealthService.name);
    const [gav2Health, otisHealth] = await Promise.all([
      fetchJson(
        GAV2_BASE_URL,
        `/api/services/${encodedService}/health`,
        `GAv2 sampled health for ${sanitizeDiagnosticText(sampledHealthService.name)}`,
      ),
      fetchJson(
        OTIS_BASE_URL,
        `/services/${encodedService}/health`,
        `Otis sampled health for ${sanitizeDiagnosticText(sampledHealthService.name)}`,
      ),
    ]);
    recordDifference(
      `Sampled health HTTP status differs for ${sampledHealthService.name}`,
      otisHealth.status,
      gav2Health.status,
    );
    recordDifference(
      `Sampled health parity failed for ${sampledHealthService.name}`,
      healthSemantic(otisHealth.body),
      healthSemantic(gav2Health.body),
    );
    t.diagnostic(`Sampled direct health service: ${sanitizeDiagnosticText(sampledHealthService.name)}`);
  } else if (checkedHealthServices.size === 0) {
    blockingDifferences.push("No common Windows service with health support was found");
  }

  const logService = gav2Items.find((item) =>
    item.host === "windows" &&
    otisByName.has(item.name) &&
    item.capabilities?.logs?.supported,
  );
  assert.ok(logService, "No common Windows service with bounded log support was found");

  const encodedLogService = encodeURIComponent(logService.name);
  const [gav2Logs, otisLogs] = await Promise.all([
    fetchJson(
      GAV2_BASE_URL,
      `/api/services/${encodedLogService}/logs`,
      `GAv2 logs for ${sanitizeDiagnosticText(logService.name)}`,
    ),
    fetchJson(
      OTIS_BASE_URL,
      `/services/${encodedLogService}/logs`,
      `Otis logs for ${sanitizeDiagnosticText(logService.name)}`,
    ),
  ]);
  recordDifference(`Log HTTP status differs for ${logService.name}`, otisLogs.status, gav2Logs.status);
  recordDifference(
    `Log parity failed for ${logService.name}`,
    logCompatibilitySemantic(otisLogs.body),
    logCompatibilitySemantic(gav2Logs.body),
  );
  const logSafety = logSafetyFindings(gav2Logs.body, otisLogs.body, MAX_LOG_CHARS);
  blockingDifferences.push(...logSafety.blockingDifferences);
  legacyGaps.push(...logSafety.legacyGaps);
  t.diagnostic(
    `Otis bounded-log enforcement: ${JSON.stringify({
      maxLogChars: MAX_LOG_CHARS,
      logLength: logSafety.otisLogLength,
      logsTruncatedType: typeof otisLogs.body?.logsTruncated,
    })}`,
  );
  for (const legacyGap of legacyGaps) {
    t.diagnostic(`Documented GAv2 legacy gap: ${legacyGap}`);
  }

  if (blockingDifferences.length === 0) {
    t.diagnostic("Blocking migration incompatibilities: none");
  }
  assert.deepEqual(
    blockingDifferences,
    [],
    "Live read-only blocking migration incompatibilities were detected",
  );
});
