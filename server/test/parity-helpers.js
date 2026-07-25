const { createHash } = require("node:crypto");

const MAX_LOG_CHARS = 12000;

function fingerprint(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 10);
}

function sanitizeDiagnosticText(value) {
  let text = String(value);
  const redact = (kind) => (match) => `[redacted-${kind}:${fingerprint(match)}]`;

  text = text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, redact("url"));
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, redact("bearer"));
  text = text.replace(
    /\b(?:authorization|proxy-authorization|cookie|set-cookie|x-[a-z0-9-]*auth[a-z0-9-]*|api[-_ ]?key|token|password|passwd|secret|credential)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    redact("sensitive"),
  );
  text = text.replace(
    /\bheaders?\s*[:=]\s*(?:\{[^}]*\}|"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    redact("headers"),
  );
  text = text.replace(
    /\b[A-Z][A-Z0-9_]{2,}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/g,
    redact("env"),
  );
  return text;
}

function safeScalar(value) {
  if (value == null) return null;
  if (typeof value === "string") return sanitizeDiagnosticText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  return `[unexpected-${Array.isArray(value) ? "array" : typeof value}]`;
}

function firstScalar(...values) {
  return safeScalar(values.find((value) => value != null));
}

function sanitizeDiagnosticArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => safeScalar(item));
}

function inventoryItems(body) {
  if (Array.isArray(body?.items)) return body.items;
  if (Array.isArray(body?.services)) return body.services;
  if (Array.isArray(body?.data?.services)) return body.data.services;
  return [];
}

function managerOf(service) {
  return service?.manager || service?.runtime?.manager || service?.inventory?.manager || null;
}

function healthStatusOf(service) {
  return service?.health?.status || service?.runtime?.health || service?.status || "unknown";
}

function evidenceShape(service) {
  return {
    warnings: Array.isArray(service?.warnings),
    lastErrorHints: Array.isArray(service?.lastErrorHints),
    classificationKeys: Object.keys(service?.classification || {}).sort(),
    healthCheckKeys: Object.keys(service?.health?.checks || {}).sort(),
  };
}

function inventoryIdentitySemantic(service) {
  return {
    name: service?.name || null,
    host: service?.host || "unknown",
    manager: managerOf(service),
    source: service?.source || null,
    evidenceShape: evidenceShape(service),
  };
}

function supportsHealthChecks(service) {
  return service?.capabilities?.health?.supported === true;
}

function collectInventoryHealthMismatches(gav2ByName, otisByName) {
  const mismatches = [];
  for (const [name, gav2Service] of gav2ByName) {
    const otisService = otisByName.get(name);
    if (!otisService) continue;
    const gav2Status = healthStatusOf(gav2Service);
    const otisStatus = healthStatusOf(otisService);
    if (gav2Status !== otisStatus) {
      mismatches.push({ name, gav2Service, otisService, gav2Status, otisStatus });
    }
  }
  return mismatches;
}

function healthSemantic(body) {
  return {
    ok: Boolean(body?.ok),
    serviceName: safeScalar(body?.serviceName),
    host: safeScalar(body?.host || "unknown"),
    manager: safeScalar(body?.manager),
    code: safeScalar(body?.code),
    mode: safeScalar(body?.mode),
    status: safeScalar(body?.status),
    executor: safeScalar(body?.executor),
    derivedFrom: safeScalar(body?.derivedFrom),
    verificationShape: {
      method: safeScalar(body?.verification?.method),
      ok: Boolean(body?.verification?.ok),
      hasStatus: body?.verification?.status != null,
    },
  };
}

function logCompatibilitySemantic(body) {
  return {
    ok: Boolean(body?.ok),
    serviceName: safeScalar(body?.serviceName),
    host: safeScalar(body?.host || "unknown"),
    manager: safeScalar(body?.manager),
    code: safeScalar(body?.code),
    executor: safeScalar(body?.executor),
    hasLogs: typeof body?.logs === "string",
  };
}

function pm2StatusOf(service) {
  return firstScalar(
    service?.runtime?.pm2?.status,
    service?.runtime?.pm2Status,
    service?.pm2?.status,
    service?.process?.status,
    service?.health?.checks?.pm2?.status,
    service?.runtime?.status,
  );
}

function uptimeOf(service) {
  return firstScalar(
    service?.runtime?.pm2?.uptime,
    service?.runtime?.pm2?.uptimeMs,
    service?.runtime?.uptime,
    service?.runtime?.uptimeMs,
    service?.pm2?.uptime,
    service?.pm2?.uptimeMs,
    service?.process?.uptime,
    service?.health?.checks?.pm2?.uptime,
    service?.health?.checks?.pm2?.uptimeMs,
    service?.uptime,
  );
}

function restartCountOf(service) {
  return firstScalar(
    service?.runtime?.pm2?.restartCount,
    service?.runtime?.pm2?.restarts,
    service?.runtime?.restartCount,
    service?.runtime?.restarts,
    service?.pm2?.restartCount,
    service?.pm2?.restarts,
    service?.process?.restartCount,
    service?.health?.checks?.pm2?.restartCount,
    service?.health?.checks?.pm2?.restarts,
    service?.restartCount,
  );
}

function warningsOf(service) {
  return sanitizeDiagnosticArray(
    Array.isArray(service?.warnings) ? service.warnings : service?.health?.warnings,
  );
}

function lastErrorHintsOf(service) {
  return sanitizeDiagnosticArray(
    Array.isArray(service?.lastErrorHints)
      ? service.lastErrorHints
      : service?.health?.lastErrorHints,
  );
}

function inventoryHealthDiagnostic(mismatch, resolution) {
  const { name, gav2Service, otisService, gav2Status, otisStatus } = mismatch;
  return {
    serviceName: safeScalar(name),
    resolution,
    inventoryStatuses: {
      gav2: safeScalar(gav2Status),
      otis: safeScalar(otisStatus),
    },
    warnings: {
      gav2: warningsOf(gav2Service),
      otis: warningsOf(otisService),
    },
    lastErrorHints: {
      gav2: lastErrorHintsOf(gav2Service),
      otis: lastErrorHintsOf(otisService),
    },
    pm2Status: {
      gav2: pm2StatusOf(gav2Service),
      otis: pm2StatusOf(otisService),
    },
    uptime: {
      gav2: uptimeOf(gav2Service),
      otis: uptimeOf(otisService),
    },
    restartCount: {
      gav2: restartCountOf(gav2Service),
      otis: restartCountOf(otisService),
    },
    healthCheckKeys: {
      gav2: Object.keys(gav2Service?.health?.checks || {}).sort(),
      otis: Object.keys(otisService?.health?.checks || {}).sort(),
    },
  };
}

function logSafetyFindings(gav2Body, otisBody, maxLogChars = MAX_LOG_CHARS) {
  const blockingDifferences = [];
  const legacyGaps = [];
  const gav2Logs = typeof gav2Body?.logs === "string" ? gav2Body.logs : null;
  const otisLogs = typeof otisBody?.logs === "string" ? otisBody.logs : null;

  if (otisLogs != null && otisLogs.length > maxLogChars) {
    blockingDifferences.push(
      `Otis logs exceeded MAX_LOG_CHARS (${otisLogs.length} > ${maxLogChars})`,
    );
  }
  if (typeof otisBody?.logsTruncated !== "boolean") {
    blockingDifferences.push("Otis logsTruncated is not a boolean");
  }

  if (gav2Logs != null && gav2Logs.length > maxLogChars) {
    legacyGaps.push(`GAv2 logs are unbounded (${gav2Logs.length} > ${maxLogChars})`);
  }
  if (typeof gav2Body?.logsTruncated !== "boolean") {
    legacyGaps.push("GAv2 does not expose boolean logsTruncated metadata");
  }

  return {
    blockingDifferences,
    legacyGaps,
    otisLogLength: otisLogs?.length ?? null,
    gav2LogLength: gav2Logs?.length ?? null,
  };
}

module.exports = {
  MAX_LOG_CHARS,
  collectInventoryHealthMismatches,
  healthSemantic,
  inventoryHealthDiagnostic,
  inventoryIdentitySemantic,
  inventoryItems,
  logCompatibilitySemantic,
  logSafetyFindings,
  sanitizeDiagnosticText,
  supportsHealthChecks,
};
