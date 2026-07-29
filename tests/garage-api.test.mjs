import assert from "node:assert/strict";
import test from "node:test";

import { GarageApiError, garageApiFetch } from "../app/garage-api.ts";

const originalFetch = global.fetch;
const originalEnvironment = {
  NODE_ENV: process.env.NODE_ENV,
  GARAGE_API_BASE_URL: process.env.GARAGE_API_BASE_URL,
  GARAGE_API_AUTH_TOKEN: process.env.GARAGE_API_AUTH_TOKEN,
  GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK: process.env.GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK,
  GARAGE_API_ROLLBACK_BASE_URL: process.env.GARAGE_API_ROLLBACK_BASE_URL,
  GARAGE_UI_ORIGIN: process.env.GARAGE_UI_ORIGIN,
};

function restoreEnvironment() {
  global.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function developmentEnvironment() {
  process.env.NODE_ENV = "development";
  delete process.env.GARAGE_API_BASE_URL;
  delete process.env.GARAGE_API_AUTH_TOKEN;
  delete process.env.GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK;
  delete process.env.GARAGE_API_ROLLBACK_BASE_URL;
  delete process.env.GARAGE_UI_ORIGIN;
}

test.afterEach(restoreEnvironment);

test("development bridge defaults to the local Otis control-plane on 3011", async () => {
  developmentEnvironment();
  const requests = [];
  global.fetch = async (url, init) => {
    requests.push({ url: String(url), redirect: init.redirect });
    return Response.json({ ok: true, items: [] });
  };

  const response = await garageApiFetch("/services");
  assert.equal(response.status, 200);
  assert.deepEqual(requests, [
    { url: "http://127.0.0.1:3011/services", redirect: "manual" },
  ]);
});

test("an unavailable primary bridge returns a bounded provider error by default", async () => {
  developmentEnvironment();
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    throw new Error("provider unavailable");
  };

  await assert.rejects(
    garageApiFetch("/services"),
    (error) => error instanceof GarageApiError && error.status === 502 && error.message === "Live Garage API is unavailable.",
  );
  assert.equal(calls, 1);
});

test("explicit development rollback is transport-only and targets 3010", async () => {
  developmentEnvironment();
  process.env.GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK = "true";
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (urls.length === 1) throw new Error("primary unavailable");
    return Response.json({ ok: true, items: [] });
  };

  const response = await garageApiFetch("/services");
  assert.equal(response.status, 200);
  assert.deepEqual(urls, [
    "http://127.0.0.1:3011/services",
    "http://127.0.0.1:3010/services",
  ]);
});

test("HTTP failures and redirects never trigger development rollback", async () => {
  developmentEnvironment();
  process.env.GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK = "true";
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return Response.json({ error: "unavailable" }, { status: 503 });
  };

  const failure = await garageApiFetch("/services");
  assert.equal(failure.status, 503);
  assert.equal(calls, 1);

  global.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:3010/services" } });
  };
  await assert.rejects(
    garageApiFetch("/services"),
    (error) => error instanceof GarageApiError && error.status === 502 && /redirect/.test(error.message),
  );
  assert.equal(calls, 2);
});

test("state-changing requests are never eligible for rollback", async () => {
  developmentEnvironment();
  process.env.GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK = "true";
  process.env.GARAGE_API_AUTH_TOKEN = "test-action-token";
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    throw new Error("primary unavailable");
  };

  await assert.rejects(
    garageApiFetch("/actions/proposals", {
      method: "POST",
      headers: { "X-AIBRY-OPERATOR-ID": "operator@example.test" },
      body: "{}",
    }),
    GarageApiError,
  );
  assert.equal(calls, 1);
});

test("state-changing requests require an operator and forward the trusted Origin", async () => {
  developmentEnvironment();
  process.env.GARAGE_API_AUTH_TOKEN = "test-token";
  const requests = [];
  global.fetch = async (url, init) => {
    requests.push({
      url: String(url),
      operatorId: new Headers(init.headers).get("X-AIBRY-OPERATOR-ID"),
      origin: new Headers(init.headers).get("Origin"),
    });
    return Response.json({ ok: true, execution: { available: false } });
  };

  await assert.rejects(
    garageApiFetch("/actions/proposals", { method: "POST", body: "{}" }),
    (error) => error instanceof GarageApiError && error.status === 401,
  );
  assert.equal(requests.length, 0);

  const response = await garageApiFetch("/actions/proposals", {
    method: "POST",
    headers: { "X-AIBRY-OPERATOR-ID": "operator@example.test" },
    body: "{}",
  });
  assert.equal(response.status, 200);
  assert.deepEqual(requests, [
    {
      url: "http://127.0.0.1:3011/actions/proposals",
      operatorId: "operator@example.test",
      origin: "http://127.0.0.1:5173",
    },
  ]);
});

test("the upstream allowlist excludes every execution and direct restart path", async () => {
  developmentEnvironment();
  process.env.GARAGE_API_AUTH_TOKEN = "test-action-token";
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return Response.json({ ok: true });
  };

  for (const path of [
    "/restart",
    "/execute",
    "/services/trackmaster-api/restart",
    "/actions/proposals/11111111-1111-4111-8111-111111111111/execute",
  ]) {
    await assert.rejects(garageApiFetch(path, { method: "POST", body: "{}" }), GarageApiError);
  }
  assert.equal(calls, 0);
});

test("the upstream allowlist permits only the exact memory proposal paths and methods", async () => {
  developmentEnvironment();
  process.env.GARAGE_API_AUTH_TOKEN = "test-action-token";
  const proposalName = "2026-07-29-memory-review.patch.md";
  const requests = [];
  global.fetch = async (url, init) => {
    requests.push({ url: String(url), method: init.method || "GET" });
    return Response.json({ ok: true, items: [] });
  };

  await garageApiFetch("/memory/patch-proposals");
  await garageApiFetch(`/memory/patch-proposals/${proposalName}`);
  await garageApiFetch(`/memory/patch-proposals/${proposalName}/apply`, {
    method: "POST",
    headers: { "X-AIBRY-OPERATOR-ID": "operator@example.test" },
    body: "{}",
  });
  await garageApiFetch(`/memory/patch-proposals/${proposalName}/neutralize`, {
    method: "POST",
    headers: { "X-AIBRY-OPERATOR-ID": "operator@example.test" },
    body: "{}",
  });

  assert.deepEqual(requests.map(({ url, method }) => ({ url, method })), [
    { url: "http://127.0.0.1:3011/memory/patch-proposals", method: "GET" },
    { url: `http://127.0.0.1:3011/memory/patch-proposals/${proposalName}`, method: "GET" },
    { url: `http://127.0.0.1:3011/memory/patch-proposals/${proposalName}/apply`, method: "POST" },
    { url: `http://127.0.0.1:3011/memory/patch-proposals/${proposalName}/neutralize`, method: "POST" },
  ]);

  const callCount = requests.length;
  for (const [path, method = "GET"] of [
    ["/memory/patch-proposals/notes.md"],
    ["/memory/patch-proposals/%2e%2e%2foutside.patch.md"],
    [`/memory/patch-proposals/${proposalName}/execute`, "POST"],
    ["/memory/patch-proposals?name=anything"],
  ]) {
    await assert.rejects(
      garageApiFetch(path, {
        method,
        ...(method === "POST" ? { headers: { "X-AIBRY-OPERATOR-ID": "operator@example.test" } } : {}),
      }),
      GarageApiError,
    );
  }
  assert.equal(requests.length, callCount);
});
