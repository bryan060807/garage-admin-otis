import assert from "node:assert/strict";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

async function loadWorker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${Math.random()}`);
  return (await import(workerUrl.href)).default;
}

const workerEnvironment = {
  ASSETS: {
    fetch: async () => new Response("Not found", { status: 404 }),
  },
};

const executionContext = {
  waitUntil() {},
  passThroughOnException() {},
};

test("renders development preview metadata", async () => {
  const worker = await loadWorker();

  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: {
        accept: "text/html",
        "oai-authenticated-user-email": "operator@example.test",
      },
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  assert.match(await response.text(), developmentPreviewMeta);
});

test("does not render the developer observation inspector in the production operator UI", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html", "oai-authenticated-user-email": "operator@example.test" },
    }),
    workerEnvironment,
    executionContext,
  );

  assert.doesNotMatch(await response.text(), /Observation Inspector/);
});

test("does not require a ChatGPT identity header for Garage API bridge requests", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/api/services", { headers: { accept: "application/json" } }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Live Garage API credentials are not configured." });
});

test("does not attempt a live bridge request until it is configured", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/api/services", {
      headers: { "oai-authenticated-user-email": "operator@example.test" },
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Live Garage API credentials are not configured." });
});

test("rejects malformed service names before contacting the Garage API", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/api/services/TrackMaster/health", {
      headers: { "oai-authenticated-user-email": "operator@example.test" },
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid service name." });
});

test("rejects malformed restart proposals before contacting the Garage API", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/api/actions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "oai-authenticated-user-email": "operator@example.test",
      },
      body: JSON.stringify({ actionType: "restart-service", serviceName: "trackmaster", host: "windows" }),
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid restart proposal." });
});
