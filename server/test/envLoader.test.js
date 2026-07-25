const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { parseEnv } = require("node:util");

const { loadRootEnvironment } = require("../src/envLoader");

function missingFileError(filePath) {
  const error = new Error(`Missing ${filePath}`);
  error.code = "ENOENT";
  return error;
}

function createHarness(files, operatingSystemEnvironment = {}) {
  const environment = { ...operatingSystemEnvironment };
  const loadCalls = [];
  const rootDir = path.resolve("virtual-repository-root");

  return {
    environment,
    loadCalls,
    options: {
      rootDir,
      readFileSync(filePath) {
        const fileName = path.basename(filePath);
        if (!Object.hasOwn(files, fileName)) throw missingFileError(filePath);
        return files[fileName];
      },
      loadEnvFile(filePath) {
        const fileName = path.basename(filePath);
        loadCalls.push(fileName);
        const parsed = parseEnv(files[fileName]);
        for (const [key, value] of Object.entries(parsed)) {
          if (!Object.hasOwn(environment, key)) environment[key] = value;
        }
      },
    },
  };
}

test("operating-system environment overrides .env.local and .env", () => {
  const harness = createHarness(
    {
      ".env.local": "BRIDGE_VALUE=local\nLOCAL_ONLY=yes\n",
      ".env": "BRIDGE_VALUE=root\nROOT_ONLY=yes\n",
    },
    { BRIDGE_VALUE: "operating-system" },
  );

  const result = loadRootEnvironment(harness.options);

  assert.deepEqual(result.loadedFiles, [".env.local", ".env"]);
  assert.deepEqual(harness.loadCalls, [".env.local", ".env"]);
  assert.equal(harness.environment.BRIDGE_VALUE, "operating-system");
  assert.equal(harness.environment.LOCAL_ONLY, "yes");
  assert.equal(harness.environment.ROOT_ONLY, "yes");
});

test(".env.local overrides .env", () => {
  const harness = createHarness({
    ".env.local": "BRIDGE_VALUE=local\n",
    ".env": "BRIDGE_VALUE=root\n",
  });

  loadRootEnvironment(harness.options);

  assert.equal(harness.environment.BRIDGE_VALUE, "local");
  assert.deepEqual(harness.loadCalls, [".env.local", ".env"]);
});

test("missing environment files are allowed", () => {
  const harness = createHarness({});

  assert.deepEqual(loadRootEnvironment(harness.options), { loadedFiles: [] });
  assert.deepEqual(harness.loadCalls, []);
});

test("malformed environment files fail clearly without exposing their content", () => {
  const harness = createHarness({
    ".env.local": "ADMIN_BRIDGE_TOKEN='unterminated-secret\n",
  });

  assert.throws(
    () => loadRootEnvironment(harness.options),
    (error) => {
      assert.match(error.message, /^Malformed environment file \.env\.local at line 1\.$/);
      assert.doesNotMatch(error.message, /unterminated-secret/);
      return true;
    },
  );
  assert.deepEqual(harness.loadCalls, []);
});