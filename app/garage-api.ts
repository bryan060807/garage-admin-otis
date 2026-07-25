const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const UPSTREAM_TIMEOUT_MS = 8_000;
const MAX_UPSTREAM_RESPONSE_BYTES = 256 * 1024;

export class GarageApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function parseGarageApiBase(value: string): URL {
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

function developmentRollbackEnabled() {
  return process.env.NODE_ENV === "development" &&
    process.env.GARAGE_API_ENABLE_DEVELOPMENT_ROLLBACK === "true";
}

function garageApiBases(allowRollback: boolean): URL[] {
  const development = process.env.NODE_ENV === "development";
  const primary = parseGarageApiBase(
    development
      ? process.env.GARAGE_API_BASE_URL || "http://127.0.0.1:3011/"
      : process.env.GARAGE_API_BASE_URL || "",
  );
  const bases = [primary];

  if (allowRollback && developmentRollbackEnabled()) {
    const rollback = parseGarageApiBase(
      process.env.GARAGE_API_ROLLBACK_BASE_URL || "http://127.0.0.1:3010/",
    );
    if (rollback.href !== primary.href) bases.push(rollback);
  }

  return bases;
}

function upstreamUrl(path: string, base: URL): URL {
  return new URL(path, base);
}

function isReadOnlyControlPlaneRequest(path: string, init: RequestInit) {
  const method = String(init.method || "GET").toUpperCase();
  return method === "GET" && (
    path === "/services" || /^\/services\/[a-z0-9][a-z0-9-]{0,79}\/(health|logs)$/.test(path)
  );
}

export function assertServiceName(value: string): string {
  if (!SERVICE_NAME.test(value)) {
    throw new GarageApiError("Invalid service name.", 400);
  }
  return value;
}

export async function requireGarageOperator() {
  return {
    id: "garage-operator",
    email: "operator@garage.invalid",
    name: "Garage Operator",
    displayName: "Garage Operator",
  };
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new GarageApiError("Origin not allowed.", 403);
  }
}

export async function garageApiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new GarageApiError("Invalid Garage API path.", 500);
  }

  const token = process.env.GARAGE_API_AUTH_TOKEN;
  if (!token && process.env.NODE_ENV !== "development") {
    throw new GarageApiError("Live Garage API credentials are not configured.", 503);
  }

  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (token) headers.set("X-AIBRY-AUTH", token);

  const bases = garageApiBases(isReadOnlyControlPlaneRequest(path, init));
  let response: Response | null = null;

  for (const base of bases) {
    try {
      response = await fetch(upstreamUrl(path, base), {
        ...init,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      break;
    } catch {
      // Development rollback is intentionally transport-only. HTTP failures,
      // redirects, and state-changing requests never fall through to GAv2.
    }
  }

  if (!response) {
    throw new GarageApiError("Live Garage API is unavailable.", 502);
  }

  if (response.status >= 300 && response.status < 400) {
    throw new GarageApiError("Live Garage API returned a redirect.", 502);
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
