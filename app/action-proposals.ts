export type ActionProposalState = "proposed" | "approved" | "rejected" | "expired";

export type ActionAuditEvent = {
  id: string;
  proposalId: string;
  eventType: "proposal.created" | "proposal.approved" | "proposal.rejected" | "proposal.expired";
  timestamp: string;
  actorId: string;
  actorDisplayName: string;
  previousState: ActionProposalState | null;
  nextState: ActionProposalState;
  version: number;
  metadata: Record<string, unknown>;
};

export type ActionProposal = {
  id: string;
  caseId: string;
  actionType: "restart-service";
  serviceName: string;
  targetHost: string;
  targetManager: string;
  targetProcessName: string;
  targetExecutor: string;
  state: ActionProposalState;
  version: number;
  expectedVersion: number;
  reason: string;
  evidenceRefs: string[];
  proposalFingerprint: string;
  idempotencyKey: string;
  authoritySource: string;
  createdAt: string;
  createdBy: { id: string; displayName: string };
  expiresAt: string;
  reviewedAt: string | null;
  reviewedBy: { id: string; displayName: string } | null;
  reviewNote: string | null;
  externalKernelRef: null;
  executionResult: null;
  verificationResult: null;
  events: ActionAuditEvent[];
};

export const VOLATILE_ACTION_WARNING =
  "Preview action state is volatile and resets when the control plane restarts.";

export const APPROVED_EXECUTION_UNAVAILABLE =
  "Approved — execution is not available in this milestone.";

const PROPOSAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATES = new Set<ActionProposalState>(["proposed", "approved", "rejected", "expired"]);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function operator(value: unknown) {
  const item = record(value);
  const id = text(item?.id);
  const displayName = text(item?.displayName);
  return id && displayName ? { id, displayName } : null;
}

function normalizeEvent(value: unknown): ActionAuditEvent | null {
  const item = record(value);
  const eventType = text(item?.eventType);
  const nextState = text(item?.nextState) as ActionProposalState | null;
  const previousState = item?.previousState === null ? null : text(item?.previousState) as ActionProposalState | null;
  if (
    !item ||
    !text(item.id) ||
    !text(item.proposalId) ||
    !["proposal.created", "proposal.approved", "proposal.rejected", "proposal.expired"].includes(eventType || "") ||
    !text(item.timestamp) ||
    !text(item.actorId) ||
    !text(item.actorDisplayName) ||
    !nextState ||
    !STATES.has(nextState) ||
    (previousState !== null && !STATES.has(previousState)) ||
    !Number.isSafeInteger(item.version)
  ) {
    return null;
  }
  return {
    id: text(item.id)!,
    proposalId: text(item.proposalId)!,
    eventType: eventType as ActionAuditEvent["eventType"],
    timestamp: text(item.timestamp)!,
    actorId: text(item.actorId)!,
    actorDisplayName: text(item.actorDisplayName)!,
    previousState,
    nextState,
    version: item.version as number,
    metadata: record(item.metadata) || {},
  };
}

export function normalizeActionProposal(value: unknown): ActionProposal | null {
  const item = record(value);
  const id = text(item?.id);
  const state = text(item?.state) as ActionProposalState | null;
  const createdBy = operator(item?.createdBy);
  const reviewedBy = item?.reviewedBy === null ? null : operator(item?.reviewedBy);
  const evidenceRefs = Array.isArray(item?.evidenceRefs)
    ? item.evidenceRefs.filter((entry): entry is string => typeof entry === "string").slice(0, 12)
    : null;
  const events = Array.isArray(item?.events) ? item.events.map(normalizeEvent).filter(Boolean) as ActionAuditEvent[] : null;

  if (
    !item ||
    !id ||
    !PROPOSAL_ID.test(id) ||
    !state ||
    !STATES.has(state) ||
    item.actionType !== "restart-service" ||
    !text(item.caseId) ||
    !text(item.serviceName) ||
    !text(item.targetHost) ||
    !text(item.targetManager) ||
    !text(item.targetProcessName) ||
    !text(item.targetExecutor) ||
    !Number.isSafeInteger(item.version) ||
    !Number.isSafeInteger(item.expectedVersion) ||
    !text(item.reason) ||
    !evidenceRefs?.length ||
    !text(item.proposalFingerprint) ||
    !text(item.idempotencyKey) ||
    !text(item.authoritySource) ||
    !text(item.createdAt) ||
    !createdBy ||
    !text(item.expiresAt) ||
    (item.reviewedAt !== null && !text(item.reviewedAt)) ||
    (item.reviewedBy !== null && !reviewedBy) ||
    (item.reviewNote !== null && typeof item.reviewNote !== "string") ||
    item.externalKernelRef !== null ||
    item.executionResult !== null ||
    item.verificationResult !== null ||
    !events
  ) {
    return null;
  }

  return {
    id,
    caseId: text(item.caseId)!,
    actionType: "restart-service",
    serviceName: text(item.serviceName)!,
    targetHost: text(item.targetHost)!,
    targetManager: text(item.targetManager)!,
    targetProcessName: text(item.targetProcessName)!,
    targetExecutor: text(item.targetExecutor)!,
    state,
    version: item.version as number,
    expectedVersion: item.expectedVersion as number,
    reason: text(item.reason)!,
    evidenceRefs,
    proposalFingerprint: text(item.proposalFingerprint)!,
    idempotencyKey: text(item.idempotencyKey)!,
    authoritySource: text(item.authoritySource)!,
    createdAt: text(item.createdAt)!,
    createdBy,
    expiresAt: text(item.expiresAt)!,
    reviewedAt: item.reviewedAt === null ? null : text(item.reviewedAt),
    reviewedBy,
    reviewNote: item.reviewNote === null ? null : item.reviewNote as string,
    externalKernelRef: null,
    executionResult: null,
    verificationResult: null,
    events,
  };
}

export function normalizeActionProposals(value: unknown): ActionProposal[] | null {
  const root = record(value);
  if (!Array.isArray(root?.items)) return null;
  const items = root.items.map(normalizeActionProposal);
  return items.every(Boolean) ? items as ActionProposal[] : null;
}

export function actionConfirmation(kind: "approve" | "reject", proposalId: string): string {
  return `${kind === "approve" ? "APPROVE" : "REJECT"} ${proposalId}`;
}
