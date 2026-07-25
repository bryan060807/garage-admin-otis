import { createHash } from "node:crypto";
import { cp, mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { commandName, createSitesEnvironment, durationMs, projectRoot, runtimeRoot } from "./sites-runtime.mjs";

async function run(command, args, env, timeoutMs, killAfterMs) {
  await new Promise((resolve, reject) => {
    const npmEntrypoint = command === "npm" ? process.env.npm_execpath : undefined;
    const executable = npmEntrypoint ? process.execPath : commandName(command);
    const child = spawn(executable, npmEntrypoint ? [npmEntrypoint, ...args] : args, {
      cwd: projectRoot,
      env,
      stdio: "inherit",
    });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), killAfterMs).unref();
    }, timeoutMs);
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      if (timedOut) reject(new Error(`${command} timed out after ${timeoutMs}ms`));
      else if (code === 0) resolve();
      else reject(new Error(`${command} failed (code ${code ?? "unknown"}, signal ${signal ?? "none"})`));
    });
  });
}

const { env, paths } = await createSitesEnvironment();
const lockPath = join(runtimeRoot, "install.lock");
let lock;
for (let attempt = 0; attempt < 2; attempt += 1) {
  try {
    lock = await open(lockPath, "wx");
    await lock.writeFile(`${JSON.stringify({ pid: process.pid })}\n`);
    break;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const previous = JSON.parse(await readFile(lockPath, "utf8").catch(() => "{}"));
    try {
      if (!Number.isInteger(previous.pid)) throw Object.assign(new Error("invalid lock"), { code: "EINVAL" });
      process.kill(previous.pid, 0);
    } catch (lockError) {
      if (lockError.code !== "ESRCH" && lockError.code !== "EINVAL") {
        throw new Error(`Another dependency install is already running for ${projectRoot}.`);
      }
      await rm(lockPath, { force: true });
      continue;
    }
    throw new Error(`Another dependency install is already running for ${projectRoot}.`);
  }
}
if (!lock) throw new Error(`Could not acquire the dependency-install lock for ${projectRoot}.`);

try {
  const lockfilePath = join(projectRoot, "package-lock.json");
  const lockfile = await readFile(lockfilePath);
  const lockfileSha256 = createHash("sha256").update(lockfile).digest("hex");
  const seed = process.env.SITES_NPM_CACHE_SEED;
  let useSeededCache = false;
  if (seed) {
    const seedHashPath = join(seed, ".sites-lockfile-sha256");
    const seedHash = await readFile(seedHashPath, "utf8").catch(() => null);
    if (seedHash?.trim() === lockfileSha256) {
      console.log("[sites] restoring image-seeded npm cache");
      await mkdir(paths.cache, { recursive: true });
      await cp(seed, paths.cache, { recursive: true, force: true });
      useSeededCache = true;
      console.log("[sites] image cache seed matched; registry fallback remains available");
    } else {
      console.log("[sites] image cache seed does not match this lockfile; using the network path");
    }
  }

  console.log("[sites] running exactly one bounded npm ci");
  env.NPM_CONFIG_MAXSOCKETS = "1";
  env.NPM_CONFIG_FETCH_RETRIES = "0";
  env.NPM_CONFIG_FETCH_TIMEOUT = "30000";
  const npmCiArgs = ["ci", "--include=dev", "--cache", paths.cache];
  if (useSeededCache) npmCiArgs.push("--prefer-offline");
  await run("npm", npmCiArgs, env, durationMs(process.env.SITES_INSTALL_TIMEOUT, 480_000), durationMs(process.env.SITES_INSTALL_KILL_AFTER, 15_000));

  await stat(join(projectRoot, "node_modules", ".bin", process.platform === "win32" ? "vinext.cmd" : "vinext"));
  await writeFile(join(projectRoot, "node_modules", ".sites-install.json"), `${JSON.stringify({ lockfile_sha256: lockfileSha256, node: process.version, platform: `${process.platform}-${process.arch}` }, null, 2)}\n`);
  console.log("[sites] npm ci passed and vinext is available");
} finally {
  await lock?.close();
  await rm(lockPath, { force: true });
}
