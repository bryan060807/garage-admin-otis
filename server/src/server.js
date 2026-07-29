const http = require("node:http");
const { createHash, timingSafeEqual } = require("node:crypto");

const config = require("./config");
const { ActionDomainError } = require("./actions/actionService");
const bridgeClient = require("./lib/bridgeClient");
const actionRoutes = require("./routes/actions");
const { MemoryProposalError } = require("./routes/memoryProposals");
const memoryProposalRoutes = require("./routes/memoryProposals");
const servicesRoutes = require("./routes/services");

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const JSON_CONTENT_TYPE = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const MAX_JSON_BODY_BYTES = 32 * 1024;
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3011;
const DEFAULT_ACTION_ALLOWED_ORIGINS = new Set([
  "http://127.0.0.1:5173",
  "http://localhost:5173",
]);

class HttpBoundaryError extends Error {
  constructor(code, message, status, headers = {}) {
    super(message);
    this.name = "HttpBoundaryError";
    this.code = code;
    this.status = status;
    this.headers = headers;
  }
}

function sendJson(response, status, body, headers = {}) {
  const payload = JSON.stringify(body);

  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(payload);
}

function errorBody(code, message, details = null) {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  };
}

function decodeServiceName(value) {
  let serviceName;

  try {
    serviceName = decodeURIComponent(value);
  } catch {
    return null;
  }

  return SERVICE_NAME.test(serviceName) ? serviceName : null;
}

function timingSafeTokenMatch(actual, expected) {
  const actualDigest = createHash("sha256").update(actual, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function requireActionAuthentication(request, expectedToken) {
  if (!expectedToken) {
    throw new HttpBoundaryError(
      "action_auth_unconfigured",
      "Action mutation authentication is not configured.",
      503,
    );
  }

  const requestToken = request.headers["x-aibry-auth"];
  if (typeof requestToken !== "string" || !requestToken) {
    throw new HttpBoundaryError("action_auth_required", "Action authentication is required.", 401);
  }
  if (!timingSafeTokenMatch(requestToken, expectedToken)) {
    throw new HttpBoundaryError("action_auth_forbidden", "Action authentication failed.", 403);
  }
}

function requireActionOperator(request, expectedOperatorId) {
  const operatorId = request.headers["x-aibry-operator-id"];
  if (typeof operatorId !== "string" || !operatorId.trim()) {
    throw new HttpBoundaryError("action_operator_required", "Authenticated operator identity is required.", 401);
  }
  if (operatorId.trim() !== expectedOperatorId) {
    throw new HttpBoundaryError("action_operator_forbidden", "Operator identity is not authorized.", 403);
  }
}

function requireActionOrigin(request, allowedOrigins = DEFAULT_ACTION_ALLOWED_ORIGINS) {
  const origin = request.headers.origin;
  if (typeof origin !== "string" || !origin.trim()) {
    throw new HttpBoundaryError("action_origin_required", "A trusted request Origin is required.", 403);
  }
  if (!allowedOrigins.has(origin.trim())) {
    throw new HttpBoundaryError("action_origin_forbidden", "Request Origin is not trusted.", 403);
  }
}

async function readJsonBody(request) {
  const contentType = String(request.headers["content-type"] || "").trim();
  if (!JSON_CONTENT_TYPE.test(contentType)) {
    throw new HttpBoundaryError(
      "json_content_type_required",
      "Content-Type must be application/json.",
      415,
    );
  }

  const declaredLength = Number(request.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
    request.resume();
    throw new HttpBoundaryError("request_body_too_large", "JSON request body is too large.", 413);
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new HttpBoundaryError("request_body_too_large", "JSON request body is too large.", 413);
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpBoundaryError("invalid_json", "Request body must contain valid JSON.", 400);
  }
}

function actionRoute(pathname) {
  if (pathname === "/actions/proposals") {
    return { kind: "collection", proposalId: null };
  }
  const match = /^\/actions\/proposals\/([^/]+)(?:\/(approve|reject))?$/.exec(pathname);
  if (!match) return null;
  let proposalId;
  try {
    proposalId = decodeURIComponent(match[1]);
  } catch {
    proposalId = "";
  }
  return {
    kind: match[2] || "item",
    proposalId,
  };
}

function actionFilters(url) {
  const filters = {};
  for (const [key, value] of url.searchParams) {
    if (Object.hasOwn(filters, key)) {
      throw new ActionDomainError("duplicate_filter", "Proposal filters may appear only once.", 400);
    }
    filters[key] = value;
  }
  return filters;
}

function memoryProposalRoute(requestUrl) {
  const rawUrl = String(requestUrl || "");
  const queryIndex = rawUrl.indexOf("?");
  const rawPath = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  if (!rawPath.startsWith("/memory/patch-proposals")) return null;
  if (queryIndex !== -1) return { kind: "invalid", name: null };
  if (rawPath === "/memory/patch-proposals") return { kind: "collection", name: null };

  const match = /^\/memory\/patch-proposals\/([^/]+)(?:\/(apply|neutralize))?$/.exec(rawPath);
  if (!match || match[1].includes("%") || match[1].includes("\\")) {
    return { kind: "invalid", name: null };
  }
  return { kind: match[2] || "item", name: match[1] };
}

function createRequestHandler(options = {}) {
  const handlers = options.handlers || servicesRoutes;
  const actions = options.actionHandlers || actionRoutes;
  const memoryProposals = options.memoryProposalHandlers || memoryProposalRoutes;
  const getProviderSummary = options.getProviderSummary || bridgeClient.getProviderSummary;
  const actionAllowedOrigins = new Set(
    options.actionAllowedOrigins || [
      ...DEFAULT_ACTION_ALLOWED_ORIGINS,
      ...(config.garageUiOrigin ? [config.garageUiOrigin] : []),
    ],
  );
  const actionAuthToken = options.actionAuthToken ?? config.garageApiAuthToken;
  const actionOperatorId = options.actionOperatorId ?? config.garageOperatorId;

  return async function requestHandler(request, response) {
    try {
      const url = new URL(request.url || "/", "http://control-plane.local");

      if (request.method === "GET" && url.pathname === "/health") {
        const adminBridge = await getProviderSummary();
        sendJson(response, 200, {
          ok: true,
          service: "garage-admin-otis-control-plane",
          status: "ok",
          providers: {
            windows: {
              configured: true,
            },
            adminBridge,
          },
        });
        return;
      }

      if (request.method === "GET" && url.pathname === "/services") {
        const result = await handlers.listServices();
        sendJson(response, result.status, result.body);
        return;
      }

      if (request.method === "GET") {
        const match = /^\/services\/([^/]+)\/(health|logs)$/.exec(url.pathname);

        if (match) {
          const serviceName = decodeServiceName(match[1]);
          if (!serviceName) {
            sendJson(response, 400, errorBody("invalid_service_name", "Invalid service name."));
            return;
          }

          const result = match[2] === "health"
            ? await handlers.getServiceHealth(serviceName)
            : await handlers.getServiceLogs(serviceName);
          sendJson(response, result.status, result.body);
          return;
        }
      }

      const matchedActionRoute = actionRoute(url.pathname);
      if (matchedActionRoute) {
        if (matchedActionRoute.kind === "collection" && request.method === "GET") {
          const result = await actions.listProposals(actionFilters(url));
          sendJson(response, result.status, result.body);
          return;
        }

        if (matchedActionRoute.kind === "item" && request.method === "GET") {
          const result = await actions.getProposal(matchedActionRoute.proposalId);
          sendJson(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && ["collection", "approve", "reject"].includes(matchedActionRoute.kind)) {
          requireActionAuthentication(request, actionAuthToken);
          requireActionOperator(request, actionOperatorId);
          requireActionOrigin(request, actionAllowedOrigins);
          const body = await readJsonBody(request);
          const result = matchedActionRoute.kind === "collection"
            ? await actions.createProposal(body)
            : matchedActionRoute.kind === "approve"
              ? await actions.approveProposal(matchedActionRoute.proposalId, body)
              : await actions.rejectProposal(matchedActionRoute.proposalId, body);
          sendJson(response, result.status, result.body);
          return;
        }

        const allow = matchedActionRoute.kind === "collection"
          ? "GET, POST"
          : matchedActionRoute.kind === "item"
            ? "GET"
            : "POST";
        sendJson(
          response,
          405,
          errorBody("method_not_allowed", "Method not allowed."),
          { Allow: allow },
        );
        return;
      }

      const matchedMemoryProposalRoute = memoryProposalRoute(request.url);
      if (matchedMemoryProposalRoute) {
        if (matchedMemoryProposalRoute.kind === "invalid") {
          throw new MemoryProposalError(
            "invalid_proposal_path",
            "Invalid memory proposal path.",
            400,
          );
        }

        if (matchedMemoryProposalRoute.kind === "collection" && request.method === "GET") {
          const result = await memoryProposals.listProposals();
          sendJson(response, result.status, result.body);
          return;
        }

        if (matchedMemoryProposalRoute.kind === "item" && request.method === "GET") {
          const result = await memoryProposals.readProposal(matchedMemoryProposalRoute.name);
          sendJson(response, result.status, result.body);
          return;
        }

        if (request.method === "POST" && ["apply", "neutralize"].includes(matchedMemoryProposalRoute.kind)) {
          requireActionAuthentication(request, actionAuthToken);
          requireActionOperator(request, actionOperatorId);
          requireActionOrigin(request, actionAllowedOrigins);
          const body = await readJsonBody(request);
          const result = matchedMemoryProposalRoute.kind === "apply"
            ? await memoryProposals.applyProposal(matchedMemoryProposalRoute.name, body)
            : await memoryProposals.neutralizeProposal(matchedMemoryProposalRoute.name, body);
          sendJson(response, result.status, result.body);
          return;
        }

        const allow = ["collection", "item"].includes(matchedMemoryProposalRoute.kind) ? "GET" : "POST";
        sendJson(response, 405, errorBody("method_not_allowed", "Method not allowed."), { Allow: allow });
        return;
      }

      sendJson(response, 404, errorBody("not_found", "Route not found."));
    } catch (error) {
      if (
        error instanceof ActionDomainError ||
        error instanceof HttpBoundaryError ||
        error instanceof MemoryProposalError
      ) {
        sendJson(
          response,
          error.status,
          errorBody(error.code, error.message, error.details),
          error.headers,
        );
        return;
      }
      console.error("Control-plane request failed", error instanceof Error ? error.message : "unknown error");
      sendJson(response, 500, errorBody("internal_error", "Control-plane request failed."));
    }
  };
}

function createControlPlaneServer(options = {}) {
  return http.createServer(createRequestHandler(options));
}

function listen(server, options = {}) {
  const host = options.host || config.host || DEFAULT_HOST;
  const port = options.port ?? config.port ?? DEFAULT_PORT;

  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server);
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    if (!server.listening) {
      resolve();
      return;
    }

    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function startServer(options = {}) {
  const server = createControlPlaneServer(options);
  await listen(server, options);
  return server;
}

function installGracefulShutdown(server) {
  let closing = false;

  const shutdown = async () => {
    if (closing) return;
    closing = true;
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);

    try {
      await closeServer(server);
    } catch (error) {
      console.error("Control-plane shutdown failed", error instanceof Error ? error.message : "unknown error");
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return shutdown;
}

async function run() {
  const server = await startServer();
  installGracefulShutdown(server);
  const address = server.address();
  const host = typeof address === "object" && address ? address.address : config.host;
  const port = typeof address === "object" && address ? address.port : config.port;
  console.log(`Garage Admin Otis control-plane listening on http://${host}:${port}`);
}

if (require.main === module) {
  run().catch((error) => {
    console.error("Control-plane startup failed", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
  });
}
module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  MAX_JSON_BODY_BYTES,
  closeServer,
  createControlPlaneServer,
  createRequestHandler,
  installGracefulShutdown,
  listen,
  startServer,
};
