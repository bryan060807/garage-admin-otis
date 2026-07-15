import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateArtifact } from "./validate-artifact.mjs";
import { createSitesEnvironment, durationMs, projectRoot } from "./sites-runtime.mjs";

async function runBuild() {
  const { env } = await createSitesEnvironment();

  const cli = fileURLToPath(new URL("../node_modules/vinext/dist/cli.js", import.meta.url));
  const timeoutMs = durationMs(process.env.SITES_BUILD_TIMEOUT, 180_000);
  const killAfterMs = durationMs(process.env.SITES_BUILD_KILL_AFTER, 10_000);

  console.log("Running bounded vinext build...");
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "build"], { cwd: projectRoot, env, stdio: "inherit" });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), killAfterMs).unref();
    }, timeoutMs);

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      if (timedOut) reject(new Error(`vinext build timed out after ${timeoutMs}ms`));
      else if (code === 0) resolve();
      else reject(new Error(`vinext build failed (code ${code ?? "unknown"}, signal ${signal ?? "none"})`));
    });
  });
}

await runBuild();
await validateArtifact();
