const assert = require("node:assert/strict");
const test = require("node:test");

const { createConfig } = require("../src/config");
const {
  garageAdminOtisControlPlaneDefinition,
  garageAdminRuntimeDefinition,
} = require("../src/lib/windowsInventory");

test("legacy GAv2 and Otis control-plane ports have distinct defaults", () => {
  const runtimeConfig = createConfig({});
  const legacy = garageAdminRuntimeDefinition(runtimeConfig);
  const controlPlane = garageAdminOtisControlPlaneDefinition(runtimeConfig);

  assert.equal(legacy.serviceName, "garage-admin-v2");
  assert.equal(legacy.localPort, 3010);
  assert.equal(legacy.processName, "garage-admin-v2");
  assert.equal(controlPlane.serviceName, "garage-admin-otis-control-plane");
  assert.equal(controlPlane.localPort, 3011);
  assert.equal(controlPlane.manager, "node");
  assert.notEqual(legacy.localPort, controlPlane.localPort);
});

test("legacy and control-plane environment overrides are independent", () => {
  const legacyOverride = createConfig({ LEGACY_GARAGE_ADMIN_V2_PORT: "4010" });
  const controlPlaneOverride = createConfig({ GARAGE_CONTROL_PLANE_PORT: "4011" });

  assert.equal(garageAdminRuntimeDefinition(legacyOverride).localPort, 4010);
  assert.equal(garageAdminOtisControlPlaneDefinition(legacyOverride).localPort, 3011);
  assert.equal(garageAdminRuntimeDefinition(controlPlaneOverride).localPort, 3010);
  assert.equal(garageAdminOtisControlPlaneDefinition(controlPlaneOverride).localPort, 4011);
  assert.equal(controlPlaneOverride.port, 4011, "config.port remains the backward-compatible listener alias");
});

test("the two services share a port only when both variables explicitly do", () => {
  const defaults = createConfig({});
  const independentOverrides = createConfig({
    LEGACY_GARAGE_ADMIN_V2_PORT: "5010",
    GARAGE_CONTROL_PLANE_PORT: "5011",
  });
  const explicitSharedOverride = createConfig({
    LEGACY_GARAGE_ADMIN_V2_PORT: "5099",
    GARAGE_CONTROL_PLANE_PORT: "5099",
  });

  assert.notEqual(defaults.legacyGarageAdminV2Port, defaults.controlPlanePort);
  assert.notEqual(independentOverrides.legacyGarageAdminV2Port, independentOverrides.controlPlanePort);
  assert.equal(explicitSharedOverride.legacyGarageAdminV2Port, explicitSharedOverride.controlPlanePort);
});

test("Garage service identities are valid lowercase hyphenated identifiers", () => {
  const runtimeConfig = createConfig({});
  const names = [
    garageAdminRuntimeDefinition(runtimeConfig).serviceName,
    garageAdminOtisControlPlaneDefinition(runtimeConfig).serviceName,
  ];

  for (const name of names) {
    assert.match(name, /^[a-z0-9][a-z0-9-]*$/);
  }
});
