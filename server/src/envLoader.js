const fs = require("node:fs");
const path = require("node:path");

const ENV_FILES = [".env.local", ".env"];
const LEGACY_ENV_FILE = path.resolve(__dirname, "../../../garage-admin-v2/.env");

function malformedEnvironmentError(fileName, lineNumber) {
  return new Error(`Malformed environment file ${fileName} at line ${lineNumber}.`);
}

function closingQuoteIndex(value, quote, startIndex = 1) {
  for (let index = startIndex; index < value.length; index += 1) {
    if (value[index] === "\\" && quote === "\"") {
      index += 1;
      continue;
    }
    if (value[index] === quote) return index;
  }
  return -1;
}

function validateEnvironmentFile(contents, fileName) {
  const lines = String(contents || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  let openQuote = null;

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index];

    if (openQuote) {
      const closingIndex = closingQuoteIndex(line, openQuote.quote, 0);
      if (closingIndex === -1) continue;
      const remainder = line.slice(closingIndex + 1).trim();
      if (remainder && !remainder.startsWith("#")) {
        throw malformedEnvironmentError(fileName, lineNumber);
      }
      openQuote = null;
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const assignment = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(trimmed);
    if (!assignment) {
      throw malformedEnvironmentError(fileName, lineNumber);
    }

    const value = assignment[2].trimStart();
    const quote = value[0];
    if (quote !== "'" && quote !== "\"") continue;

    const closingIndex = closingQuoteIndex(value, quote);
    if (closingIndex === -1) {
      openQuote = { quote, lineNumber };
      continue;
    }

    const remainder = value.slice(closingIndex + 1).trim();
    if (remainder && !remainder.startsWith("#")) {
      throw malformedEnvironmentError(fileName, lineNumber);
    }
  }

  if (openQuote) {
    throw malformedEnvironmentError(fileName, openQuote.lineNumber);
  }
}

function loadEnvironmentFile(filePath, displayName, dependencies) {
  const { readFileSync, loadEnvFile } = dependencies;
  let contents;

  try {
    contents = readFileSync(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw new Error(`Failed to read environment file ${displayName}.`, { cause: error });
  }

  validateEnvironmentFile(contents, displayName);

  try {
    loadEnvFile(filePath);
  } catch (error) {
    throw new Error(`Failed to load environment file ${displayName}.`, { cause: error });
  }

  return true;
}

function loadRootEnvironment(options = {}) {
  const rootDir = options.rootDir || path.resolve(__dirname, "../..");
  const readFileSync = options.readFileSync || fs.readFileSync;
  const loadEnvFile = options.loadEnvFile || process.loadEnvFile;
  const loadedFiles = [];
  const dependencies = { readFileSync, loadEnvFile };

  for (const fileName of ENV_FILES) {
    const filePath = path.resolve(rootDir, fileName);
    if (loadEnvironmentFile(filePath, fileName, dependencies)) {
      loadedFiles.push(fileName);
    }
  }

  const legacyEnvFile = options.legacyEnvFile === undefined
    ? (options.rootDir ? null : LEGACY_ENV_FILE)
    : options.legacyEnvFile;

  if (legacyEnvFile && loadEnvironmentFile(legacyEnvFile, "legacy Garage Admin environment", dependencies)) {
    loadedFiles.push("legacy Garage Admin environment");
  }

  return { loadedFiles };
}

module.exports = {
  ENV_FILES,
  LEGACY_ENV_FILE,
  loadRootEnvironment,
  validateEnvironmentFile,
};
