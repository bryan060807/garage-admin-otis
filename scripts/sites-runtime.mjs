import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
export const runtimeRoot = process.env.SITES_RUNTIME_ROOT ?? join(projectRoot, ".sites-runtime");

export function durationMs(value, fallback) {
  const match = /^(\d+)(ms|s|m)?$/.exec(value ?? "");
  if (!match) return fallback;

  const amount = Number(match[1]);
  return amount * ({ ms: 1, s: 1_000, m: 60_000 }[match[2] ?? "ms"]);
}

export async function createSitesEnvironment() {
  const paths = {
    home: join(runtimeRoot, "home"),
    cache: join(runtimeRoot, "npm-cache"),
    xdgConfig: join(runtimeRoot, "xdg-config"),
    tmp: join(runtimeRoot, "tmp"),
    wranglerLogs: join(runtimeRoot, "wrangler", "logs"),
  };
  await Promise.all(Object.values(paths).map((path) => mkdir(path, { recursive: true })));

  const env = { ...process.env };
  Object.assign(env, {
    SITES_ENV_READY: "1",
    SITES_PROJECT_ROOT: projectRoot,
    HOME: paths.home,
    XDG_CONFIG_HOME: paths.xdgConfig,
    TMPDIR: paths.tmp,
    WRANGLER_WRITE_LOGS: "false",
    WRANGLER_LOG_PATH: paths.wranglerLogs,
    MINIFLARE_REGISTRY_PATH: join(runtimeRoot, "wrangler", "registry"),
    npm_config_cache: paths.cache,
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
  });
  for (const key of [
    "NPM_CONFIG_CACHE", "NPM_CONFIG_PROXY", "NPM_CONFIG_HTTP_PROXY", "NPM_CONFIG_HTTPS_PROXY",
    "npm_config_proxy", "npm_config_http_proxy", "npm_config_https_proxy",
  ]) delete env[key];

  const inheritedPath = process.env.Path ?? process.env.PATH ?? process.env.path ?? "";
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === "path") delete env[key];
  }
  const pathValue = [
    join(projectRoot, "node_modules", ".bin"),
    dirname(process.execPath),
    inheritedPath,
  ].filter(Boolean).join(delimiter);
  env[process.platform === "win32" ? "Path" : "PATH"] = pathValue;
  return { env, paths };
}

export function commandName(command) {
  if (process.platform !== "win32") return command;
  const localCommand = join(projectRoot, "node_modules", ".bin", `${command}.cmd`);
  if (existsSync(localCommand)) return localCommand;
  return command === "npm" ? "npm.cmd" : command;
}
