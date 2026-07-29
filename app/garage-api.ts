import { getAibryIdUser } from "./aibry-id-auth.ts";

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const PROPOSAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MEMORY_PROPOSAL_NAME = /^(?=.{1,240}$)[A-Za-z0-9][A-Za-z0-9._-]*\.patch\.md$/;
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

function isAllowedGarageApiRequest(path: string, init: RequestInit) {
  const method = String(init.method || "GET").toUpperCase();
  if (path.includes("%") || path.includes("\\") || path.includes("..") || path.includes("//")) return false;
  let url: URL;
  try {
    url = new URL(path, "http://garage-api.local");
  } catch {
    return false;
  }
  if (url.origin !== "http://garage-api.local" || url.hash) return false;

  const noQuery = url.searchParams.size === 0;
  if (method === "GET" && noQuery && (
    url.pathname === "/services" ||
    /^\/services\/[a-z0-9][a-z0-9-]{0,79}\/(health|logs)$/.test(url.pathname) ||
    /^\/actions\/proposals\/[0-9a-f-]+$/.test(url.pathname) && PROPOSAL_ID.test(url.pathname.split("/").at(-1) || "") ||
    url.pathname === "/memory/patch-proposals" ||
    /^\/memory\/patch-proposals\/[^/]+$/.test(url.pathname) &&
      MEMORY_PROPOSAL_NAME.test(url.pathname.split("/").at(-1) || "")
  )) return true;

  if (method === "GET" && url.pathname === "/actions/proposals") {
    const seen = new Set<string>();
    for (const [key, value] of url.searchParams) {
      if (seen.has(key) || !["state", "serviceName"].includes(key)) return false;
      seen.add(key);
      if (key === "state" && !["proposed", "approved", "rejected", "expired"].includes(value)) return false;
      if (key === "serviceName" && !SERVICE_NAME.test(value)) return false;
    }
    return true;
  }

  if (method === "POST" && noQuery && url.pathname === "/actions/proposals") return true;
  if (method === "POST" && noQuery) {
    const match = /^\/actions\/proposals\/([^/]+)\/(approve|reject)$/.exec(url.pathname);
    if (match) return PROPOSAL_ID.test(match[1]);
    const memoryMatch = /^\/memory\/patch-proposals\/([^/]+)\/(apply|neutralize)$/.exec(url.pathname);
    return Boolean(memoryMatch && MEMORY_PROPOSAL_NAME.test(memoryMatch[1]));
  }
  return false;
}

export function assertServiceName(value: string): string {
  if (!SERVICE_NAME.test(value)) {
    throw new GarageApiError("Invalid service name.", 400);
  }
  return value;
}

export async function requireGarageOperator() {
  const user = await getAibryIdUser();
  if (!user) {
    throw new GarageApiError("Sign in with AIBRY ID is required.", 401);
  }
  return {
    id: user.email,
    email: user.email,
    name: user.name,
    displayName: user.displayName,
  };
}

export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin")?.trim();
  if (!origin) {
    throw new GarageApiError("Origin not allowed.", 403);
  }

  const allowedOrigins = new Set([new URL(request.url).origin]);
  const configuredOrigin = process.env.GARAGE_UI_ORIGIN?.trim();
  if (configuredOrigin) allowedOrigins.add(configuredOrigin);

  if (!allowedOrigins.has(origin)) {
    throw new GarageApiError("Origin not allowed.", 403);
  }
}

export async function garageApiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith("/") || path.startsWith("//") || !isAllowedGarageApiRequest(path, init)) {
    throw new GarageApiError("Invalid Garage API path.", 500);
  }

  const token = process.env.GARAGE_API_AUTH_TOKEN;
  const stateChanging = String(init.method || "GET").toUpperCase() !== "GET";
  const operatorId = new Headers(init.headers).get("X-AIBRY-OPERATOR-ID");
  if (stateChanging && !operatorId) {
    throw new GarageApiError("Authenticated operator identity is required.", 401);
  }
  const trustedOrigin = process.env.GARAGE_UI_ORIGIN ||
    (process.env.NODE_ENV === "development" ? "http://127.0.0.1:5173" : "");
  if (stateChanging && !trustedOrigin) {
    throw new GarageApiError("Trusted Garage UI origin is not configured.", 503);
  }
  if (!token && (process.env.NODE_ENV !== "development" || stateChanging)) {
    throw new GarageApiError("Live Garage API credentials are not configured.", 503);
  }

  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (token) headers.set("X-AIBRY-AUTH", token);
  if (stateChanging && operatorId) {
    headers.set("X-AIBRY-OPERATOR-ID", operatorId);
    headers.set("Origin", trustedOrigin);
  }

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
