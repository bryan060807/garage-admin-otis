import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const projectRoot = new URL("../", import.meta.url);

export async function validateArtifact() {
  const workerUrl = new URL("dist/server/index.js", projectRoot);
  const hostingUrl = new URL("dist/.openai/hosting.json", projectRoot);

  await Promise.all([
    access(workerUrl),
    access(hostingUrl),
  ]).catch((error) => {
    error.message = `Missing Sites build artifact: ${error.message}`;
    throw error;
  });

  JSON.parse(await readFile(hostingUrl, "utf8"));

  workerUrl.searchParams.set("sites-validation", `${process.pid}-${Date.now()}`);
  const worker = await import(workerUrl.href);
  if (!worker.default || typeof worker.default.fetch !== "function") {
    throw new Error("dist/server/index.js must have an ESM default export with fetch(request, env, ctx)");
  }

  console.log("Validated Sites artifact: ESM Worker default.fetch and hosting manifest are present.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await validateArtifact();
}
