const { createHash, randomUUID } = require("node:crypto");

const serviceDiscovery = require("../lib/serviceDiscovery");
const { ActionStoreConflictError, InMemoryActionStore } = require("./actionStore");

const ACTION_TYPE = "restart-service";
const AUTHORITY_SOURCE = "garage-operator-config";
const EXECUTION_UNAVAILABLE_MESSAGE = "Approved for a future execution workflow, but execution is unavailable in this release.";
const PROPOSAL_STATES = new Set(["proposed", "approved", "rejected", "expired"]);
const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,79}$/;
const TARGET_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@:-]{0,119}$/;
const TARGET_MANAGER = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PROPOSAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EVIDENCE_REF = /^[^\u0000-\u001f\u007f]{1,240}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,119}$/;
const MIN_REASON_LENGTH = 12;
const MAX_REASON_LENGTH = 500;
const MAX_EVIDENCE_REFS = 12;
const MAX_REVIEW_NOTE_LENGTH = 500;
const MIN_REJECTION_NOTE_LENGTH = 8;

class ActionDomainError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message);
    this.name = "ActionDomainError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function domainError(code, message, status = 400, details = null) {
  return new ActionDomainError(code, message, status, details);
}

function assertRecord(value, message = "A JSON object is required.") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw domainError("invalid_request", message);
  }
  return value;
}

function rejectUnknownFields(value, allowedFields) {
  const unknownFields = Object.keys(value).filter((key) => !allowedFields.has(key));
  if (unknownFields.length > 0) {
    throw domainError("unknown_fields", "Unknown request fields are not allowed.", 400, {
      fields: unknownFields.sort(),
    });
  }
}

function normalizeBoundedText(value, field, minimum, maximum, required = true) {
  if (value == null && !required) return null;
  if (typeof value !== "string") {
    throw domainError(`invalid_${field}`, `${field} must be a string.`);
  }
  const normalized = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length < minimum || normalized.length > maximum) {
    throw domainError(
      `invalid_${field}`,
      `${field} must contain between ${minimum} and ${maximum} characters.`,
    );
  }
  return normalized;
}

function normalizeServiceName(value) {
  if (typeof value !== "string") {
    throw domainError("invalid_service_name", "serviceName must be a string.");
  }
  const normalized = value.trim().toLowerCase();
  if (!SERVICE_NAME.test(normalized)) {
    throw domainError("invalid_service_name", "Invalid service name.");
  }
  return normalized;
}

function normalizeEvidenceRefs(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_EVIDENCE_REFS) {
    throw domainError(
      "invalid_evidence_refs",
      `evidenceRefs must contain between 1 and ${MAX_EVIDENCE_REFS} references.`,
    );
  }

  const references = value.map((entry) => {
    if (typeof entry !== "string") {
      throw domainError("invalid_evidence_refs", "Each evidence reference must be a string.");
    }
    const normalized = entry.trim();
    if (!EVIDENCE_REF.test(normalized)) {
      throw domainError("invalid_evidence_refs", "Each evidence reference must be bounded text.");
    }
    return normalized;
  });

  return Array.from(new Set(references)).sort();
}

function normalizeIdempotencyKey(value) {
  if (typeof value !== "string" || !IDEMPOTENCY_KEY.test(value)) {
    throw domainError(
      "invalid_idempotency_key",
      "idempotencyKey must be 8 to 120 allowlisted characters.",
    );
  }
  return value;
}

function canonicalFingerprint(material) {
  const canonical = JSON.stringify({
    actionType: material.actionType,
    authoritySource: material.authoritySource,
    evidenceRefs: [...material.evidenceRefs].sort(),
    reason: material.reason,
    serviceName: material.serviceName,
    targetExecutor: material.targetExecutor,
    targetHost: material.targetHost,
    targetManager: material.targetManager,
    targetProcessName: material.targetProcessName,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function configuredOperator(configuration) {
  return {
    id: normalizeBoundedText(configuration.operatorId || "garage-operator", "operator_id", 1, 120),
    displayName: normalizeBoundedText(
      configuration.operatorDisplayName || "Garage Operator",
      "operator_display_name",
      1,
      120,
    ),
  };
}

function systemActor() {
  return {
    id: "garage-control-plane",
    displayName: "Garage Control Plane",
  };
}

function auditEvent(input) {
  return {
    id: input.id,
    proposalId: input.proposalId,
    eventType: input.eventType,
    timestamp: input.timestamp,
    actorId: input.actor.id,
    actorDisplayName: input.actor.displayName,
    previousState: input.previousState,
    nextState: input.nextState,
    version: input.version,
    metadata: input.metadata,
  };
}

function responseEnvelope(store, extra = {}) {
  return {
    ...extra,
    persistence: store.describePersistence(),
    execution: {
      available: false,
      message: EXECUTION_UNAVAILABLE_MESSAGE,
    },
  };
}

function serviceManager(service) {
  return service?.inventory?.manager || service?.runtime?.manager || null;
}

function serviceProcessName(service) {
  return service?.inventory?.processName || service?.runtime?.processName || service?.name || null;
}

function validateProposalId(value) {
  if (typeof value !== "string" || !PROPOSAL_ID.test(value)) {
    throw domainError("invalid_proposal_id", "Invalid proposal ID.");
  }
  return value;
}

function validateExpectedVersion(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw domainError("invalid_expected_version", "expectedVersion must be a positive integer.");
  }
  return value;
}

function createActionService(options = {}) {
  const store = options.store || new InMemoryActionStore();
  const discovery = options.serviceDiscovery || serviceDiscovery;
  const clock = options.clock || (() => Date.now());
  const idFactory = options.idFactory || randomUUID;
  const eventIdFactory = options.eventIdFactory || randomUUID;
  const configuration = {
    proposalTtlMs: options.proposalTtlMs || 30 * 60 * 1000,
    operatorId: options.operatorId || "garage-operator",
    operatorDisplayName: options.operatorDisplayName || "Garage Operator",
  };

  function nowIso() {
    return new Date(clock()).toISOString();
  }

  async function expireIfNeeded(proposal) {
    if (!proposal || proposal.state !== "proposed" || clock() < Date.parse(proposal.expiresAt)) {
      return proposal;
    }

    const timestamp = nowIso();
    const nextVersion = proposal.version + 1;
    try {
      return await store.update(proposal.id, proposal.version, (current) => ({
        ...current,
        state: "expired",
        version: nextVersion,
        expectedVersion: nextVersion,
        events: [
          ...current.events,
          auditEvent({
            id: eventIdFactory(),
            proposalId: current.id,
            eventType: "proposal.expired",
            timestamp,
            actor: systemActor(),
            previousState: "proposed",
            nextState: "expired",
            version: nextVersion,
            metadata: { reason: "proposal_ttl_elapsed" },
          }),
        ],
      }));
    } catch (error) {
      if (error instanceof ActionStoreConflictError) return store.get(proposal.id);
      throw error;
    }
  }

  async function loadProposal(proposalId) {
    const proposal = await store.get(validateProposalId(proposalId));
    if (!proposal) throw domainError("proposal_not_found", "Action proposal not found.", 404);
    return expireIfNeeded(proposal);
  }

  async function createProposal(input) {
    const body = assertRecord(input);
    rejectUnknownFields(body, new Set([
      "actionType",
      "serviceName",
      "reason",
      "evidenceRefs",
      "idempotencyKey",
    ]));

    if (body.actionType !== ACTION_TYPE) {
      throw domainError("unsupported_action_type", `Only ${ACTION_TYPE} proposals are supported.`);
    }

    const serviceName = normalizeServiceName(body.serviceName);
    const reason = normalizeBoundedText(body.reason, "reason", MIN_REASON_LENGTH, MAX_REASON_LENGTH);
    const evidenceRefs = normalizeEvidenceRefs(body.evidenceRefs);
    const idempotencyKey = normalizeIdempotencyKey(body.idempotencyKey);
    const inventory = await discovery.listUnifiedServices();
    const service = inventory.items?.find((item) => item.name === serviceName);
    if (!service) {
      throw domainError("unknown_service", "The requested service is not in the unified inventory.", 404);
    }

    const restart = service.capabilities?.restart;
    if (restart?.supported !== true) {
      throw domainError(
        "restart_unsupported",
        restart?.reason || "Restart proposals are not supported for this service.",
        409,
      );
    }

    const targetHost = service.host;
    const targetManager = serviceManager(service);
    const targetProcessName = serviceProcessName(service);
    const targetExecutor = restart.executor;
    const supportedTarget = (
      targetHost === "windows" && targetManager === "pm2" && targetExecutor === "windows-local"
    ) || (
      targetHost === "fedora" && targetExecutor === "fedora-bridge"
    );
    if (
      !supportedTarget ||
      typeof targetManager !== "string" ||
      !TARGET_MANAGER.test(targetManager) ||
      typeof targetProcessName !== "string" ||
      !TARGET_NAME.test(targetProcessName)
    ) {
      throw domainError(
        "restart_target_unavailable",
        "Trusted inventory does not expose a supported restart proposal target.",
        409,
      );
    }

    const material = {
      actionType: ACTION_TYPE,
      authoritySource: AUTHORITY_SOURCE,
      evidenceRefs,
      reason,
      serviceName,
      targetExecutor,
      targetHost,
      targetManager,
      targetProcessName,
    };
    const proposalFingerprint = canonicalFingerprint(material);
    const existing = await store.getByIdempotencyKey(idempotencyKey);
    if (existing) {
      if (existing.proposalFingerprint !== proposalFingerprint) {
        throw domainError(
          "idempotency_conflict",
          "The idempotency key is already associated with different proposal material.",
          409,
        );
      }
      return responseEnvelope(store, {
        ok: true,
        replayed: true,
        proposal: await expireIfNeeded(existing),
      });
    }

    const createdAt = nowIso();
    const actor = configuredOperator(configuration);
    const proposalId = idFactory();
    const proposal = {
      id: proposalId,
      caseId: `case-${proposalId}`,
      actionType: ACTION_TYPE,
      serviceName,
      targetHost,
      targetManager,
      targetProcessName,
      targetExecutor,
      state: "proposed",
      version: 1,
      expectedVersion: 1,
      reason,
      evidenceRefs,
      proposalFingerprint,
      idempotencyKey,
      authoritySource: AUTHORITY_SOURCE,
      createdAt,
      createdBy: actor,
      expiresAt: new Date(clock() + configuration.proposalTtlMs).toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      reviewNote: null,
      externalKernelRef: null,
      executionResult: null,
      verificationResult: null,
      events: [
        auditEvent({
          id: eventIdFactory(),
          proposalId,
          eventType: "proposal.created",
          timestamp: createdAt,
          actor,
          previousState: null,
          nextState: "proposed",
          version: 1,
          metadata: {
            evidenceCount: evidenceRefs.length,
            proposalFingerprint,
          },
        }),
      ],
    };

    try {
      await store.create(proposal);
    } catch (error) {
      if (error instanceof ActionStoreConflictError && error.code === "idempotency_key_exists") {
        const replay = await store.getByIdempotencyKey(idempotencyKey);
        if (replay?.proposalFingerprint === proposalFingerprint) {
          return responseEnvelope(store, { ok: true, replayed: true, proposal: replay });
        }
        throw domainError(
          "idempotency_conflict",
          "The idempotency key is already associated with different proposal material.",
          409,
        );
      }
      throw error;
    }

    return responseEnvelope(store, { ok: true, replayed: false, proposal });
  }

  async function listProposals(filters = {}) {
    rejectUnknownFields(filters, new Set(["state", "serviceName"]));
    let state = null;
    let serviceName = null;
    if (filters.state != null) {
      if (typeof filters.state !== "string" || !PROPOSAL_STATES.has(filters.state)) {
        throw domainError("invalid_state_filter", "Invalid proposal state filter.");
      }
      state = filters.state;
    }
    if (filters.serviceName != null) serviceName = normalizeServiceName(filters.serviceName);

    const current = [];
    for (const proposal of await store.list()) {
      current.push(await expireIfNeeded(proposal));
    }
    const items = current
      .filter((proposal) => (!state || proposal.state === state) && (!serviceName || proposal.serviceName === serviceName))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id));
    return responseEnvelope(store, { ok: true, items });
  }

  async function getProposal(proposalId) {
    return responseEnvelope(store, { ok: true, proposal: await loadProposal(proposalId) });
  }

  async function reviewProposal(proposalId, input, nextState) {
    const body = assertRecord(input);
    rejectUnknownFields(body, new Set(["expectedVersion", "confirmation", "reviewNote"]));
    const id = validateProposalId(proposalId);
    const expectedVersion = validateExpectedVersion(body.expectedVersion);
    const expectedPhrase = `${nextState === "approved" ? "APPROVE" : "REJECT"} ${id}`;
    if (body.confirmation !== expectedPhrase) {
      throw domainError("invalid_confirmation", `confirmation must exactly equal: ${expectedPhrase}`);
    }

    const optionalReviewNote = nextState === "approved" && body.reviewNote === "" ? null : body.reviewNote;
    const reviewNote = normalizeBoundedText(
      optionalReviewNote,
      "review_note",
      nextState === "rejected" ? MIN_REJECTION_NOTE_LENGTH : 1,
      MAX_REVIEW_NOTE_LENGTH,
      nextState === "rejected",
    );
    let proposal = await loadProposal(id);
    if (proposal.state !== "proposed") {
      throw domainError(
        "invalid_state_transition",
        `Cannot transition an action proposal from ${proposal.state} to ${nextState}.`,
        409,
        { previousState: proposal.state, requestedState: nextState },
      );
    }
    if (proposal.version !== expectedVersion) {
      throw domainError(
        "stale_version",
        "The proposal version has changed.",
        409,
        { currentVersion: proposal.version },
      );
    }

    const reviewedAt = nowIso();
    const reviewedBy = configuredOperator(configuration);
    const nextVersion = proposal.version + 1;
    try {
      proposal = await store.update(id, expectedVersion, (current) => ({
        ...current,
        state: nextState,
        version: nextVersion,
        expectedVersion: nextVersion,
        reviewedAt,
        reviewedBy,
        reviewNote,
        events: [
          ...current.events,
          auditEvent({
            id: eventIdFactory(),
            proposalId: current.id,
            eventType: `proposal.${nextState}`,
            timestamp: reviewedAt,
            actor: reviewedBy,
            previousState: "proposed",
            nextState,
            version: nextVersion,
            metadata: nextState === "rejected"
              ? { reviewNote }
              : { reviewNoteProvided: Boolean(reviewNote) },
          }),
        ],
      }));
    } catch (error) {
      if (error instanceof ActionStoreConflictError) {
        throw domainError("stale_version", "The proposal version has changed.", 409);
      }
      throw error;
    }

    return responseEnvelope(store, { ok: true, proposal });
  }

  return {
    createProposal,
    getProposal,
    listProposals,
    approveProposal(proposalId, input) {
      return reviewProposal(proposalId, input, "approved");
    },
    rejectProposal(proposalId, input) {
      return reviewProposal(proposalId, input, "rejected");
    },
  };
}

module.exports = {
  ACTION_TYPE,
  AUTHORITY_SOURCE,
  ActionDomainError,
  EXECUTION_UNAVAILABLE_MESSAGE,
  canonicalFingerprint,
  createActionService,
};
