const config = require("../config");

const DISCOVERY_PATHS = ["/admin/services", "/admin/service-discovery", "/admin/status", "/admin/health"];
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function sanitizeEndpoint(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.protocol}//${url.hostname}${url.port ? `:${url.port}` : ""}`;
  } catch {
    return null;
  }
}

function parseBridgeUrl(value, options = {}) {
  const endpoint = sanitizeEndpoint(value);
  let url;

  try {
    url = new URL(String(value || "").trim());
  } catch {
    return { ok: false, endpoint, errorCategory: "invalid_configuration" };
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (options.localOnly && (url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname)))
  ) {
    return { ok: false, endpoint, errorCategory: "invalid_configuration" };
  }

  return {
    ok: true,
    baseUrl: url.origin,
    endpoint: url.origin,
  };
}

function resolveBridgeTargets(configuration = config) {
  const targets = [];
  const primaryValue = String(configuration.bridgeBaseUrl || "").trim();

  if (primaryValue) {
    const primary = parseBridgeUrl(primaryValue);
    if (!primary.ok) {
      return {
        ok: false,
        configured: true,
        endpoint: primary.endpoint,
        errorCategory: primary.errorCategory,
      };
    }
    targets.push({ ...primary, kind: "configured" });
  }

  if (configuration.bridgeLocalFallbackEnabled === true) {
    const fallback = parseBridgeUrl(configuration.bridgeLocalFallbackUrl, { localOnly: true });
    if (!fallback.ok) {
      return {
        ok: false,
        configured: true,
        endpoint: fallback.endpoint,
        errorCategory: fallback.errorCategory,
      };
    }
    if (!targets.some((target) => target.baseUrl === fallback.baseUrl)) {
      targets.push({ ...fallback, kind: "local-fallback" });
    }
  }

  if (targets.length === 0) {
    return {
      ok: false,
      configured: false,
      endpoint: null,
      errorCategory: "unconfigured",
    };
  }

  return {
    ok: true,
    configured: true,
    endpoint: targets[0].endpoint,
    targets,
  };
}

function unavailableResult(resolution, overrides = {}) {
  return {
    ok: false,
    configured: resolution.configured === true,
    reachable: false,
    status: overrides.status || 503,
    endpoint: overrides.endpoint ?? resolution.endpoint ?? null,
    baseUrl: overrides.endpoint ?? resolution.endpoint ?? null,
    errorCategory: overrides.errorCategory || resolution.errorCategory || "unavailable",
    error: overrides.error || "Admin bridge provider is unavailable.",
    durationMs: overrides.durationMs ?? 0,
    ...(overrides.discoveryPath !== undefined ? { discoveryPath: overrides.discoveryPath } : {}),
  };
}

function shouldTryFallback(result) {
  return !result.ok && (
    result.errorCategory === "network" ||
    result.errorCategory === "timeout" ||
    (Number.isFinite(result.status) && result.status >= 500)
  );
}

async function request(pathname, timeoutMsOverride) {
  if (!/^\/admin\/[a-z0-9/_-]*$/i.test(pathname)) {
    return unavailableResult(
      { configured: false, endpoint: null, errorCategory: "invalid_request" },
      { status: 500, errorCategory: "invalid_request", error: "Invalid admin bridge request." },
    );
  }

  const resolution = resolveBridgeTargets();
  if (!resolution.ok) return unavailableResult(resolution);

  let lastResult = unavailableResult(resolution);

  for (const target of resolution.targets) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const configuredTimeout = Number(timeoutMsOverride || config.bridgeTimeoutMs);
    const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 10000;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers = { Accept: "application/json" };
      if (config.bridgeToken) headers["x-aibry-auth"] = config.bridgeToken;

      const response = await fetch(`${target.baseUrl}${pathname}`, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: controller.signal,
      });
      const durationMs = Date.now() - startedAt;

      if (response.status >= 300 && response.status < 400) {
        lastResult = unavailableResult(resolution, {
          status: 502,
          endpoint: target.endpoint,
          errorCategory: "redirect",
          error: "Admin bridge returned a redirect.",
          durationMs,
        });
      } else if (!response.ok) {
        if (response.body) await response.body.cancel();
        lastResult = unavailableResult(resolution, {
          status: response.status,
          endpoint: target.endpoint,
          errorCategory: "http_error",
          error: "Admin bridge returned an HTTP error.",
          durationMs,
        });
      } else {
        const responseText = await response.text();
        let payload = null;

        if (responseText) {
          try {
            payload = JSON.parse(responseText);
          } catch {
            lastResult = unavailableResult(resolution, {
              status: 502,
              endpoint: target.endpoint,
              errorCategory: "invalid_response",
              error: "Admin bridge returned an invalid response.",
              durationMs,
            });
            if (!shouldTryFallback(lastResult)) return lastResult;
            continue;
          }
        }

        return {
          ok: true,
          configured: true,
          reachable: true,
          status: response.status,
          data: payload,
          baseUrl: target.baseUrl,
          endpoint: target.endpoint,
          errorCategory: null,
          error: null,
          durationMs,
        };
      }
    } catch (error) {
      const timeoutError = error?.name === "AbortError";
      lastResult = unavailableResult(resolution, {
        status: timeoutError ? 504 : 502,
        endpoint: target.endpoint,
        errorCategory: timeoutError ? "timeout" : "network",
        error: timeoutError ? "Admin bridge request timed out." : "Admin bridge request failed.",
        durationMs: Date.now() - startedAt,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!shouldTryFallback(lastResult)) return lastResult;
  }

  return lastResult;
}

async function getHealth() {
  return request("/admin/health");
}

async function discoverServices() {
  const resolution = resolveBridgeTargets();
  if (!resolution.ok) {
    return unavailableResult(resolution, { discoveryPath: null });
  }

  const startedAt = Date.now();
  const discoveryTimeoutMs = Math.min(Number(config.bridgeTimeoutMs) || 10000, 3000);
  let lastResponse = unavailableResult(resolution, {
    error: "Admin bridge service discovery failed.",
    discoveryPath: null,
  });

  for (const discoveryPath of DISCOVERY_PATHS) {
    const response = await request(discoveryPath, discoveryTimeoutMs);
    const result = {
      ...response,
      discoveryPath,
      durationMs: Date.now() - startedAt,
    };

    if (result.ok) return result;
    lastResponse = result;

    if ([401, 403].includes(result.status) || result.errorCategory === "invalid_configuration") {
      return result;
    }
  }

  return lastResponse;
}

async function getLogs(service) {
  return request(`/admin/logs/${encodeURIComponent(service)}`);
}

function safeDiagnosticResult(result, includeDiscoveryPath = false) {
  return {
    ok: result.ok === true,
    status: Number.isFinite(result.status) ? result.status : null,
    durationMs: Number.isFinite(result.durationMs) ? result.durationMs : null,
    errorCategory: result.errorCategory || null,
    ...(includeDiscoveryPath ? { discoveryPath: result.discoveryPath || null } : {}),
  };
}

async function runBridgeDiagnostics() {
  const resolution = resolveBridgeTargets();
  const [health, discovery] = await Promise.all([
    getHealth(),
    discoverServices(),
  ]);

  return {
    ok: health.ok === true && discovery.ok === true,
    configured: resolution.configured === true,
    endpoint: health.endpoint || discovery.endpoint || resolution.endpoint || null,
    health: safeDiagnosticResult(health),
    discovery: safeDiagnosticResult(discovery, true),
  };
}

async function getProviderSummary() {
  const diagnostics = await runBridgeDiagnostics();
  const healthReachable = diagnostics.health.ok === true;
  const discoveryReachable = diagnostics.discovery.ok === true;
  const failingResult = !healthReachable
    ? diagnostics.health
    : !discoveryReachable
      ? diagnostics.discovery
      : null;

  return {
    configured: diagnostics.configured,
    reachable: healthReachable || discoveryReachable,
    endpoint: diagnostics.endpoint,
    lastStatus: diagnostics.discovery.status ?? diagnostics.health.status ?? null,
    discoveryPath: diagnostics.discovery.discoveryPath,
    errorCategory: failingResult?.errorCategory || null,
  };
}

module.exports = {
  DISCOVERY_PATHS,
  discoverServices,
  getHealth,
  getLogs,
  getProviderSummary,
  request,
  resolveBridgeTargets,
  runBridgeDiagnostics,
  sanitizeEndpoint,
};