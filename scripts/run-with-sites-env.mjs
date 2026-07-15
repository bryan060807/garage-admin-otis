import { spawn } from "node:child_process";
import { join } from "node:path";
import { commandName, createSitesEnvironment, projectRoot } from "./sites-runtime.mjs";

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("usage: node scripts/run-with-sites-env.mjs command [args...]");
  process.exit(64);
}

const { env } = await createSitesEnvironment();
const nodeEntrypoints = {
  eslint: join(projectRoot, "node_modules", "eslint", "bin", "eslint.js"),
  "drizzle-kit": join(projectRoot, "node_modules", "drizzle-kit", "bin.cjs"),
  vite: join(projectRoot, "node_modules", "vite", "bin", "vite.js"),
  vinext: join(projectRoot, "node_modules", "vinext", "dist", "cli.js"),
};
const entrypoint = nodeEntrypoints[command];
const executable = entrypoint ? process.execPath : commandName(command);
const child = spawn(executable, entrypoint ? [entrypoint, ...args] : args, {
  cwd: projectRoot,
  env,
  stdio: "inherit",
});
const result = await new Promise((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", (code, signal) => resolve({ code, signal }));
});
if (result.signal) console.error(`${command} ended from ${result.signal}.`);
process.exitCode = result.code ?? 1;
