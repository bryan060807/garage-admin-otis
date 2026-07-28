const serviceDiscovery = require("../lib/serviceDiscovery");
const serviceOperations = require("../lib/serviceOperations");

function operationResponse(response) {
  return {
    status: response.ok ? 200 : response.status || 500,
    body: {
      ...(response.data || {}),
      ok: response.ok,
      error: response.error || null,
    },
  };
}

function createServicesHandlers(dependencies = {}) {
  const discovery = dependencies.serviceDiscovery || serviceDiscovery;
  const operations = dependencies.serviceOperations || serviceOperations;

  return {
    async listServices() {
      const result = await discovery.listUnifiedServices();

      return {
        status: Array.isArray(result.items) ? 200 : 502,
        body: {
          ok: Array.isArray(result.items),
          degraded: !result.ok,
          items: result.items,
          sources: result.sources,
        },
      };
    },

    async getServiceLogs(serviceName) {
      return operationResponse(await operations.fetchServiceLogs(serviceName));
    },

    async getServiceHealth(serviceName) {
      return operationResponse(await operations.fetchServiceHealth(serviceName));
    },
  };
}

const handlers = createServicesHandlers();
const routes = Object.freeze([
  Object.freeze({ method: "GET", path: "/services", handler: handlers.listServices }),
  Object.freeze({ method: "GET", path: "/services/:service/logs", handler: handlers.getServiceLogs }),
  Object.freeze({ method: "GET", path: "/services/:service/health", handler: handlers.getServiceHealth }),
]);

module.exports = {
  createServicesHandlers,
  getServiceHealth: handlers.getServiceHealth,
  getServiceLogs: handlers.getServiceLogs,
  listServices: handlers.listServices,
  routes,
};
