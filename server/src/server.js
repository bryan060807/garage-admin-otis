const http = require("node:http");

const config = require("./config");
const bridgeClient = require("./lib/bridgeClient");
const servicesRoutes = require("./routes/services");

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 3011;

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);

  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(payload);
}

function errorBody(code, message) {
  return {
    ok: false,
    error: {
      code,
      message,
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

function createRequestHandler(options = {}) {
  const handlers = options.handlers || servicesRoutes;
  const getProviderSummary = options.getProviderSummary || bridgeClient.getProviderSummary;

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

      sendJson(response, 404, errorBody("not_found", "Route not found."));
    } catch (error) {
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
  closeServer,
  createControlPlaneServer,
  createRequestHandler,
  installGracefulShutdown,
  listen,
  startServer,
};
