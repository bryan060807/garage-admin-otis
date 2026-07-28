const assert = require("node:assert/strict");
const test = require("node:test");

const { createConfig } = require("../src/config");
const {
  garageAdminOtisControlPlaneDefinition,
  getWindowsRuntimeDefinitions,
} = require("../src/lib/windowsInventory");

test("Otis uses the dedicated control-plane port and PM2 runtime", () => {
  const runtimeConfig = createConfig({});
  const otis = garageAdminOtisControlPlaneDefinition(runtimeConfig);
  const legacy = getWindowsRuntimeDefinitions().find((service) => service.id === "garage-admin-v2");

  assert.equal(runtimeConfig.controlPlanePort, 3011);
  assert.equal(runtimeConfig.legacyGarageAdminV2Port, 3010);
  assert.equal(otis.localPort, 3011);
  assert.equal(otis.manager, "pm2");
  assert.equal(otis.processName, "garage-admin-otis-control-plane");
  assert.equal(otis.restartSupported, true);
  assert.equal(otis.logsSupported, true);
  assert.equal(legacy, undefined);
});

test("legacy and control-plane environment overrides are independent", () => {
  const runtimeConfig = createConfig({
    LEGACY_GARAGE_ADMIN_V2_PORT: "4110",
    GARAGE_CONTROL_PLANE_PORT: "4111",
  });

  assert.equal(runtimeConfig.legacyGarageAdminV2Port, 4110);
  assert.equal(runtimeConfig.controlPlanePort, 4111);
  assert.notEqual(runtimeConfig.legacyGarageAdminV2Port, runtimeConfig.controlPlanePort);
});

test("the two ports match only when both variables explicitly do", () => {
  const runtimeConfig = createConfig({
    LEGACY_GARAGE_ADMIN_V2_PORT: "4555",
    GARAGE_CONTROL_PLANE_PORT: "4555",
  });

  assert.equal(runtimeConfig.legacyGarageAdminV2Port, 4555);
  assert.equal(runtimeConfig.controlPlanePort, 4555);
});

test("Garage service identities are valid lowercase hyphenated identifiers", () => {
  const serviceNames = getWindowsRuntimeDefinitions().map((service) => service.id);
  for (const serviceName of serviceNames) {
    assert.match(serviceName, /^[a-z0-9][a-z0-9-]{0,79}$/);
  }
});
