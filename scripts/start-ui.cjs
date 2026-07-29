const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { parseEnv } = require("node:util");

const rootDir = path.resolve(__dirname, "..");
const envFiles = [
  path.resolve(rootDir, "../garage-admin-v2/.env"),
  path.join(rootDir, ".env"),
  path.join(rootDir, ".env.local"),
];

for (const filePath of envFiles) {
  try {
    const parsed = parseEnv(fs.readFileSync(filePath, "utf8"));
    Object.assign(process.env, parsed);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw new Error(`Failed to load runtime environment from ${path.basename(filePath)}.`, { cause: error });
    }
  }
}

process.env.NODE_ENV = "production";
process.env.GARAGE_API_BASE_URL ||= "http://127.0.0.1:3011";
process.env.GARAGE_UI_ORIGIN ||= "https://otis.aibrylabs.com";

const staticCachePath = path.join(rootDir, "node_modules", "vinext", "dist", "server", "static-file-cache.js");
const staticCacheSource = fs.readFileSync(staticCachePath, "utf8");
const windowsPathBug = 'relativePath: path.relative(base, batch[j]),';
const normalizedPath = 'relativePath: path.relative(base, batch[j]).split(path.sep).join("/"),';
if (staticCacheSource.includes(windowsPathBug)) {
  fs.writeFileSync(staticCachePath, staticCacheSource.replace(windowsPathBug, normalizedPath));
}

const cliPath = path.join(rootDir, "node_modules", "vinext", "dist", "cli.js");
const child = spawn(
  process.execPath,
  [cliPath, "start", "--port", "5173", "--hostname", "192.168.1.82"],
  {
    cwd: rootDir,
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  },
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}

