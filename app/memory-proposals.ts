const NAME = /^(?=.{1,240}$)[A-Za-z0-9][A-Za-z0-9._-]*\.patch\.md$/;

export type MemoryProposalSummary = {
  name: string;
  topic: string;
  generatedAt: string | null;
  modifiedAt: string;
  sourceSession: string | null;
  targetProject: string | null;
  warnings: string[];
  warningCount: number;
  sizeBytes: number;
};

export type MemoryProposalDetail = MemoryProposalSummary & {
  body: string;
};

export type MemoryProposalList = {
  items: MemoryProposalSummary[];
  degraded: boolean;
  error: string | null;
};

export type MemoryProposalMutation = {
  status: "applied" | "neutralized";
  proposal: string;
  touchedFiles: string[];
  reviewedPath: string;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function optionalString(value: unknown) {
  return typeof value === "string" && value ? value : null;
}

function warnings(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    : [];
}

export function normalizeMemoryProposal(value: unknown): MemoryProposalSummary | null {
  const item = record(value);
  if (!item || typeof item.name !== "string" || !NAME.test(item.name) || item.name.includes("..")) return null;
  if (
    typeof item.topic !== "string" ||
    typeof item.modifiedAt !== "string" ||
    !Number.isFinite(item.sizeBytes) ||
    Number(item.sizeBytes) < 0
  ) return null;
  const proposalWarnings = warnings(item.warnings);
  return {
    name: item.name,
    topic: item.topic,
    generatedAt: optionalString(item.generatedAt),
    modifiedAt: item.modifiedAt,
    sourceSession: optionalString(item.sourceSession),
    targetProject: optionalString(item.targetProject),
    warnings: proposalWarnings,
    warningCount: proposalWarnings.length,
    sizeBytes: Number(item.sizeBytes),
  };
}

export function normalizeMemoryProposalList(value: unknown): MemoryProposalList | null {
  const payload = record(value);
  if (!payload || !Array.isArray(payload.items)) return null;
  const items = payload.items.map(normalizeMemoryProposal).filter((item): item is MemoryProposalSummary => Boolean(item));
  if (items.length !== payload.items.length) return null;
  const error = record(payload.error);
  return {
    items,
    degraded: payload.degraded === true,
    error: optionalString(error?.message),
  };
}

export function normalizeMemoryProposalDetail(value: unknown): MemoryProposalDetail | null {
  const payload = record(value);
  const item = record(payload?.item);
  const summary = normalizeMemoryProposal(item);
  if (!summary || typeof item?.body !== "string") return null;
  return { ...summary, body: item.body };
}

export function normalizeMemoryProposalMutation(value: unknown): MemoryProposalMutation | null {
  const payload = record(value);
  const reviewed = record(payload?.reviewed);
  if (
    !payload ||
    (payload.status !== "applied" && payload.status !== "neutralized") ||
    typeof payload.proposal !== "string" ||
    !NAME.test(payload.proposal) ||
    typeof reviewed?.relativePath !== "string"
  ) return null;
  const touchedFiles = Array.isArray(payload.touchedFiles)
    ? payload.touchedFiles.filter((item): item is string => typeof item === "string")
    : [];
  return {
    status: payload.status,
    proposal: payload.proposal,
    touchedFiles,
    reviewedPath: reviewed.relativePath,
  };
}

function explicitRootRelativePath(value: string) {
  const normalized = value.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.length > 260 ||
    normalized.startsWith("/") ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    /^[A-Za-z]:/.test(normalized) ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  ) return null;
  return normalized;
}

export function proposalImpactFiles(detail: MemoryProposalDetail) {
  const files = new Set<string>();
  if (detail.targetProject) files.add(detail.targetProject);
  for (const match of detail.body.matchAll(/^\s*-\s+file:\s*(.+?)\s*$/gm)) {
    const file = explicitRootRelativePath(match[1]);
    if (file) files.add(file);
  }
  return Array.from(files);
}
