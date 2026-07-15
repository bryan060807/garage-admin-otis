import { getChatGPTUser } from "./chatgpt-auth";

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const UPSTREAM_TIMEOUT_MS = 8_000;
const MAX_UPSTREAM_RESPONSE_BYTES = 256 * 1024;

export class GarageApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function garageApiBase(): URL {
  const value = process.env.GARAGE_API_BASE_URL;
  if (!value) {
    throw new GarageApiError("Live Garage API bridge is not configured.", 503);
  }

  let base: URL;
  try {
    base = new URL(value);
  } catch {
    throw new GarageApiError("Live Garage API bridge is misconfigured.", 503);
  }

  const localHttp = base.protocol === "http:" && (base.hostname === "localhost" || base.hostname === "127.0.0.1");
  if (
    (base.protocol !== "https:" && !localHttp) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.search ||
    base.hash
  ) {
    throw new GarageApiError("Live Garage API bridge is misconfigured.", 503);
  }

  return base;
}

function upstreamUrl(path: string): URL {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new GarageApiError("Invalid Garage API path.", 500);
  }
  return new URL(path, garageApiBase());
}

export function assertServiceName(value: string): string {
  if (!SERVICE_NAME.test(value)) {
    throw new GarageApiError("Invalid service name.", 400);
  }
  return value;
}

export async function requireGarageOperator() {
  const user = await getChatGPTUser();
  if (!user) throw new GarageApiError("Operator sign-in is required.", 401);
  return user;
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new GarageApiError("Origin not allowed.", 403);
  }
}

export async function garageApiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = process.env.GARAGE_API_AUTH_TOKEN;
  if (!token) {
    throw new GarageApiError("Live Garage API credentials are not configured.", 503);
  }

  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set("X-AIBRY-AUTH", token);

  let response: Response;
  try {
    response = await fetch(upstreamUrl(path), {
      ...init,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    throw new GarageApiError("Live Garage API is unavailable.", 502);
  }

  const contentType = response.headers.get("content-type") || "";
  const declaredLength = Number(response.headers.get("content-length"));
  if (
    !/^application\/json(?:\s*;|$)/i.test(contentType) ||
    (Number.isFinite(declaredLength) && declaredLength > MAX_UPSTREAM_RESPONSE_BYTES)
  ) {
    throw new GarageApiError("Live Garage API returned an invalid response.", 502);
  }
  const body = await response.text();
  if (new TextEncoder().encode(body).byteLength > MAX_UPSTREAM_RESPONSE_BYTES) {
    throw new GarageApiError("Live Garage API returned an invalid response.", 502);
  }
  try {
    JSON.parse(body);
  } catch {
    throw new GarageApiError("Live Garage API returned an invalid response.", 502);
  }
  if (!response.ok) {
    return Response.json(
      { error: "Live Garage API request failed." },
      { status: response.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  return new Response(body, {
    status: response.status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    },
  });
}

export function garageApiErrorResponse(error: unknown) {
  if (error instanceof GarageApiError) {
    return Response.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  }
  console.error("Garage API bridge failed", error instanceof Error ? error.message : "unknown error");
  return Response.json({ error: "Garage API bridge failed." }, { status: 502, headers: { "Cache-Control": "no-store" } });
}
