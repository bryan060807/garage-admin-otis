import assert from "node:assert/strict";
import test from "node:test";

import { isAllowedOrigin } from "../app/api/otis/route.ts";

const originalGarageUiOrigin = process.env.GARAGE_UI_ORIGIN;

function restoreGarageUiOrigin() {
  if (originalGarageUiOrigin === undefined) delete process.env.GARAGE_UI_ORIGIN;
  else process.env.GARAGE_UI_ORIGIN = originalGarageUiOrigin;
}

function otisRequest({ origin, forwardedProto, forwardedHost }) {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  if (forwardedProto) headers.set("x-forwarded-proto", forwardedProto);
  if (forwardedHost) headers.set("x-forwarded-host", forwardedHost);
  return new Request("http://127.0.0.1:3000/api/otis", { method: "POST", headers });
}

test.afterEach(restoreGarageUiOrigin);

test("accepts the exact configured public OTIS Console origin", () => {
  process.env.GARAGE_UI_ORIGIN = "https://garage.example.test";
  assert.equal(isAllowedOrigin(otisRequest({ origin: "https://garage.example.test" })), true);
});

test("accepts the exact origin reconstructed from forwarded proto and host", () => {
  process.env.GARAGE_UI_ORIGIN = "https://configured.example.test";
  assert.equal(isAllowedOrigin(otisRequest({
    origin: "https://garage.example.test",
    forwardedProto: "https",
    forwardedHost: "garage.example.test",
  })), true);
});

test("rejects a hostile supplied origin", () => {
  process.env.GARAGE_UI_ORIGIN = "https://garage.example.test";
  assert.equal(isAllowedOrigin(otisRequest({
    origin: "https://garage.example.test.attacker.invalid",
    forwardedProto: "https",
    forwardedHost: "garage.example.test",
  })), false);
});

test("accepts the direct request URL origin", () => {
  process.env.GARAGE_UI_ORIGIN = "https://configured.example.test";
  assert.equal(isAllowedOrigin(otisRequest({ origin: "http://127.0.0.1:3000" })), true);
});
