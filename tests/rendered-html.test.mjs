import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

const TEST_EMAIL = "operator@example.test";
const TEST_SESSION_SECRET = "test-only-otis-session-secret-0123456789abcdef";

process.env.AIBRY_ID_SESSION_SECRET = TEST_SESSION_SECRET;
process.env.OTIS_ALLOWED_EMAIL = TEST_EMAIL;
process.env.GARAGE_OPERATOR_ID = TEST_EMAIL;

function authenticatedCookie() {
  const now = Math.floor(Date.now() / 1000);
  const envelope = {
    payload: {
      sub: "test-operator-subject",
      email: TEST_EMAIL,
      name: "Test Operator",
      displayName: "Test Operator",
    },
    issuedAt: now,
    expiresAt: now + 3600,
  };
  const encoded = Buffer.from(JSON.stringify(envelope)).toString("base64url");
  const signature = createHmac("sha256", TEST_SESSION_SECRET).update(encoded).digest("base64url");
  return `__Host-otis_session=${encoded}.${signature}`;
}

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
        cookie: authenticatedCookie(),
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

test("renders the authenticated Memory Center without presenting fake history", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/proposals", {
      headers: { accept: "text/html", cookie: authenticatedCookie() },
    }),
    workerEnvironment,
    executionContext,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /MEMORY CENTER/);
  assert.match(html, /APPLIED/);
  assert.match(html, /NEUTRALIZED/);
  assert.match(html, /THIS SESSION/);
  assert.match(html, /Durable history coming next/);
  assert.match(html, /aria-disabled="true"/);
});

test("does not render the developer observation inspector in the production operator UI", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html", cookie: authenticatedCookie() },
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

test("Otis text and transcription endpoints require the signed-in AIBRY ID operator", async () => {
  const worker = await loadWorker();
  const textResponse = await worker.fetch(
    new Request("http://localhost/api/otis", { headers: { accept: "application/json" } }),
    workerEnvironment,
    executionContext,
  );
  const form = new FormData();
  form.append("audio", new Blob([new Uint8Array(512)], { type: "audio/webm" }), "ignored.webm");
  const transcriptionResponse = await worker.fetch(
    new Request("http://localhost/api/otis/transcribe", {
      method: "POST",
      headers: { origin: "http://localhost" },
      body: form,
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(textResponse.status, 401);
  assert.equal(transcriptionResponse.status, 401);
});

test("authenticated transcription rejects hostile origins and unsupported audio before provider access", async () => {
  const worker = await loadWorker();
  const hostileForm = new FormData();
  hostileForm.append("audio", new Blob([new Uint8Array(512)], { type: "audio/webm" }), "ignored.webm");
  const hostileResponse = await worker.fetch(
    new Request("http://localhost/api/otis/transcribe", {
      method: "POST",
      headers: { origin: "https://attacker.example", cookie: authenticatedCookie() },
      body: hostileForm,
    }),
    workerEnvironment,
    executionContext,
  );
  const unsupportedForm = new FormData();
  unsupportedForm.append("audio", new Blob([new Uint8Array(512)], { type: "text/plain" }), "ignored.txt");
  const unsupportedResponse = await worker.fetch(
    new Request("http://localhost/api/otis/transcribe", {
      method: "POST",
      headers: { origin: "http://localhost", cookie: authenticatedCookie() },
      body: unsupportedForm,
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(hostileResponse.status, 403);
  assert.equal(unsupportedResponse.status, 415);
  assert.deepEqual(await unsupportedResponse.json(), {
    error: { code: "unsupported_audio", message: "This audio format is not supported." },
  });
});

test("authenticated transcription rejects empty and oversized uploads before provider access", async () => {
  const worker = await loadWorker();
  const emptyForm = new FormData();
  emptyForm.append("audio", new Blob([], { type: "audio/webm" }), "ignored.webm");
  const emptyResponse = await worker.fetch(
    new Request("http://localhost/api/otis/transcribe", {
      method: "POST",
      headers: { origin: "http://localhost", cookie: authenticatedCookie(), "cf-connecting-ip": "192.0.2.20" },
      body: emptyForm,
    }),
    workerEnvironment,
    executionContext,
  );
  const oversizedResponse = await worker.fetch(
    new Request("http://localhost/api/otis/transcribe", {
      method: "POST",
      headers: {
        origin: "http://localhost",
        cookie: authenticatedCookie(),
        "cf-connecting-ip": "192.0.2.21",
        "content-type": "multipart/form-data; boundary=bounded-test",
        "content-length": String(7 * 1024 * 1024),
      },
      body: "--bounded-test--",
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(emptyResponse.status, 400);
  assert.equal(oversizedResponse.status, 413);
});

test("does not attempt a live bridge request until it is configured", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/api/services", {
      headers: { cookie: authenticatedCookie() },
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
      headers: { cookie: authenticatedCookie() },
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
    new Request("http://localhost/api/actions/proposals", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost",
        cookie: authenticatedCookie(),
      },
      body: JSON.stringify({ actionType: "restart-service", serviceName: "trackmaster", host: "windows" }),
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Unknown request fields are not allowed." });
});

test("enforces same-origin action mutations before contacting the control plane", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/api/actions/proposals", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({
        actionType: "restart-service",
        serviceName: "trackmaster-api",
        reason: "Observed health evidence requires operator review.",
        evidenceRefs: ["trackmaster-api|service-health|live|2026-07-25T12:00:00.000Z"],
        idempotencyKey: "restart-trackmaster-001",
      }),
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Origin not allowed." });
});

test("rejects caller-supplied review identity fields", async () => {
  const worker = await loadWorker();
  const proposalId = "11111111-1111-4111-8111-111111111111";
  const response = await worker.fetch(
    new Request(`http://localhost/api/actions/proposals/${proposalId}/approve`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost",
        cookie: authenticatedCookie(),
      },
      body: JSON.stringify({
        expectedVersion: 1,
        confirmation: `APPROVE ${proposalId}`,
        reviewedBy: "browser-spoof",
      }),
    }),
    workerEnvironment,
    executionContext,
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Unknown request fields are not allowed." });
});

test("renders the volatile-state and approved-non-executable action boundary", async () => {
  const worker = await loadWorker();
  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html", cookie: authenticatedCookie() },
    }),
    workerEnvironment,
    executionContext,
  );
  const html = await response.text();
  assert.match(html, /Preview action state is volatile and resets when the control plane restarts\./);
  assert.match(html, /Approved [—-] execution is not available in this milestone\./);
});
