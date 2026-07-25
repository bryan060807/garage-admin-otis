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
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    throw new Error("primary unavailable");
  };

  await assert.rejects(garageApiFetch("/api/actions", { method: "POST", body: "{}" }), GarageApiError);
  assert.equal(calls, 1);
});