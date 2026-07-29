const { constants: fsConstants } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");

const config = require("../config");

const PROPOSAL_NAME = /^(?=.{1,240}$)[A-Za-z0-9][A-Za-z0-9._-]*\.patch\.md$/;
const MAX_WORKER_OUTPUT_BYTES = 12 * 1024;
const REVIEWED_STATES = new Set(["applied", "neutralized"]);

class MemoryProposalError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message);
    this.name = "MemoryProposalError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function memoryError(code, message, status = 400, details = null) {
  return new MemoryProposalError(code, message, status, details);
}

function normalizeProposalName(value) {
  if (
    typeof value !== "string" ||
    !PROPOSAL_NAME.test(value) ||
    value.includes("..") ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("%")
  ) {
    throw memoryError("invalid_proposal_name", "Invalid memory proposal filename.");
  }
  return value;
}

function isWithinRoot(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function assertWithinRoot(rootPath, candidatePath, code = "invalid_proposal_path") {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  if (!isWithinRoot(resolvedRoot, resolvedCandidate)) {
    throw memoryError(code, "Memory proposal path is outside the configured memory root.");
  }
  return resolvedCandidate;
}

function proposalPathForName(name, memoryRoot) {
  const safeName = normalizeProposalName(name);
  const root = path.resolve(memoryRoot);
  const proposalsDir = assertWithinRoot(root, path.join(root, "proposed_patches"));
  const proposalPath = assertWithinRoot(root, path.join(proposalsDir, safeName));
  if (path.dirname(proposalPath) !== proposalsDir) {
    throw memoryError("invalid_proposal_path", "Invalid memory proposal path.");
  }
  return { proposalPath, proposalsDir, root, safeName };
}

async function resolveExistingProposal(name, memoryRoot) {
  const resolved = proposalPathForName(name, memoryRoot);
  try {
    const [rootRealPath, proposalRealPath, stat] = await Promise.all([
      fs.realpath(resolved.root),
      fs.realpath(resolved.proposalPath),
      fs.lstat(resolved.proposalPath),
    ]);
    if (!stat.isFile() || stat.isSymbolicLink() || !isWithinRoot(rootRealPath, proposalRealPath)) {
      throw memoryError("invalid_proposal_path", "Memory proposal is not a confined regular file.");
    }
    return { ...resolved, proposalRealPath, rootRealPath, stat };
  } catch (error) {
    if (error instanceof MemoryProposalError) throw error;
    if (error?.code === "ENOENT") {
      throw memoryError("proposal_not_found", "Memory proposal not found.", 404);
    }
    throw memoryError("proposal_read_failed", "Memory proposal could not be inspected.", 503);
  }
}

function parseProposalFrontmatter(text) {
  const match = String(text || "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return {};

  const metadata = {};
  for (const line of match[1].split(/\r?\n/)) {
    const simple = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!simple) continue;
    metadata[simple[1]] = simple[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return metadata;
}

function stripProposalFrontmatter(text) {
  return String(text || "").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

function parseProposalReviewWarnings(text) {
  const body = stripProposalFrontmatter(text);
  const match = body.match(/(?:^|\r?\n)## REVIEW_WARNINGS\r?\n([\s\S]*?)(?=\r?\n##\s+|$)/i);
  if (!match) return [];
  return match[1]
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^-\s*/, "").trim())
    .filter((line) => line && line !== "-");
}

function sanitizeMetadataText(value, maximum = 240) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, maximum) : null;
}

function rootRelativeMetadataPath(value, memoryRoot) {
  if (typeof value !== "string" || !value.trim()) return null;
  const root = path.resolve(memoryRoot);
  const supplied = value.trim();
  const candidate = path.isAbsolute(supplied) ? path.resolve(supplied) : path.resolve(root, supplied);
  if (!isWithinRoot(root, candidate)) return null;
  const relative = path.relative(root, candidate).replace(/\\/g, "/");
  return relative && !relative.startsWith("../") ? relative : null;
}

function proposalSummary(name, stat, text, memoryRoot) {
  const metadata = parseProposalFrontmatter(text);
  const warnings = parseProposalReviewWarnings(text);
  return {
    name,
    topic: sanitizeMetadataText(metadata.topic) || name.replace(/\.patch\.md$/, ""),
    generatedAt: sanitizeMetadataText(metadata.generated_at, 80),
    modifiedAt: stat.mtime.toISOString(),
    sourceSession: rootRelativeMetadataPath(metadata.source_session, memoryRoot),
    targetProject: rootRelativeMetadataPath(metadata.target_project, memoryRoot),
    warnings,
    warningCount: warnings.length,
    sizeBytes: stat.size,
  };
}

function proposalDocument(text, memoryRoot) {
  let document = String(text || "");
  const roots = [
    path.resolve(memoryRoot),
    path.resolve(memoryRoot).replace(/\\/g, "/"),
  ].sort((left, right) => right.length - left.length);
  for (const root of roots) {
    if (!root) continue;
    document = document.split(root).join("[memory-root]");
  }
  return document;
}

function sanitizedWorkerText(value, memoryRoot) {
  if (!value) return "";
  let text = String(value).slice(0, MAX_WORKER_OUTPUT_BYTES);
  const roots = [
    path.resolve(memoryRoot),
    path.resolve(memoryRoot).replace(/\\/g, "/"),
  ].sort((left, right) => right.length - left.length);
  for (const root of roots) {
    if (!root) continue;
    text = text.split(root).join("[memory-root]");
  }
  return text
    .replace(/\b(api[_-]?key|authorization|password|secret|token)\s*[:=]\s*[^\s]+/gi, "$1=[redacted]")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

function rootRelativeTouchedFile(value, memoryRoot) {
  if (typeof value !== "string" || !value.trim()) return null;
  const root = path.resolve(memoryRoot);
  const supplied = value.trim();
  const candidate = path.isAbsolute(supplied) ? path.resolve(supplied) : path.resolve(root, supplied);
  if (!isWithinRoot(root, candidate)) return null;
  const relative = path.relative(root, candidate).replace(/\\/g, "/");
  return relative && relative !== ".." && !relative.startsWith("../") ? relative : null;
}

function sanitizeTouchedFiles(values, memoryRoot) {
  const items = Array.isArray(values) ? values : String(values || "").split(/\r?\n/);
  return Array.from(new Set(items.map((value) => rootRelativeTouchedFile(value, memoryRoot)).filter(Boolean)));
}

function execFileAsync(command, args, options) {
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout = "", stderr = "") => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function defaultApplyExecutor({ command, proposalPath, memoryRoot, workerRoot, timeoutMs }) {
  return execFileAsync(command, ["apply-patch", proposalPath], {
    cwd: workerRoot,
    env: {
      ...process.env,
      GARAGE_MEMORY_ROOT: memoryRoot,
    },
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: MAX_WORKER_OUTPUT_BYTES,
  });
}

function requireConfirmation(input, action, name) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw memoryError("invalid_request", "A JSON object is required.");
  }
  const unknownFields = Object.keys(input).filter((field) => field !== "confirmation");
  if (unknownFields.length > 0) {
    throw memoryError("unknown_fields", "Unknown request fields are not allowed.", 400, {
      fields: unknownFields.sort(),
    });
  }
  const expected = `${action} ${name}`;
  if (input.confirmation !== expected) {
    throw memoryError("confirmation_required", `confirmation must exactly equal: ${expected}`);
  }
}

async function ensureReviewedDirectory(memoryRoot, reviewedState) {
  if (!REVIEWED_STATES.has(reviewedState)) {
    throw memoryError("invalid_reviewed_state", "Invalid reviewed proposal state.");
  }
  const root = path.resolve(memoryRoot);
  const reviewedDir = assertWithinRoot(root, path.join(root, "reviewed_patches", reviewedState));
  await fs.mkdir(reviewedDir, { recursive: true });
  try {
    const [rootRealPath, reviewedRealPath] = await Promise.all([
      fs.realpath(root),
      fs.realpath(reviewedDir),
    ]);
    if (!isWithinRoot(rootRealPath, reviewedRealPath)) {
      throw memoryError("invalid_reviewed_proposal_path", "Reviewed proposal path is outside the memory root.");
    }
  } catch (error) {
    if (error instanceof MemoryProposalError) throw error;
    throw memoryError("proposal_archive_failed", "Reviewed proposal directory is unavailable.", 503);
  }
  return reviewedDir;
}

async function archiveProposal(name, reviewedState, memoryRoot, clock) {
  const source = await resolveExistingProposal(name, memoryRoot);
  const reviewedDir = await ensureReviewedDirectory(memoryRoot, reviewedState);
  const timestamp = clock().toISOString().replace(/[.:]/g, "-");

  for (let collision = 0; collision < 1_000; collision += 1) {
    const collisionPart = collision === 0 ? "" : `__${collision}`;
    const archiveName = `${timestamp}${collisionPart}__${source.safeName}`;
    const archivePath = assertWithinRoot(source.root, path.join(reviewedDir, archiveName), "invalid_reviewed_proposal_path");
    if (path.dirname(archivePath) !== reviewedDir) {
      throw memoryError("invalid_reviewed_proposal_path", "Invalid reviewed proposal path.");
    }

    try {
      await fs.copyFile(source.proposalPath, archivePath, fsConstants.COPYFILE_EXCL);
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw memoryError("proposal_archive_failed", "Memory proposal could not be archived.", 500);
    }

    try {
      await fs.unlink(source.proposalPath);
    } catch {
      try {
        await fs.unlink(archivePath);
      } catch {
        // Preserve the original pending proposal and report a bounded failure.
      }
      throw memoryError("proposal_archive_failed", "Memory proposal could not be removed from the pending queue.", 500);
    }

    return {
      name: archiveName,
      status: reviewedState,
      relativePath: path.relative(source.root, archivePath).replace(/\\/g, "/"),
    };
  }

  throw memoryError("proposal_archive_collision", "A unique reviewed proposal archive name could not be allocated.", 409);
}

function createMemoryProposalService(options = {}) {
  const memoryRoot = path.resolve(options.memoryRoot || config.garageMemoryRoot);
  const workerRoot = path.resolve(options.workerRoot || config.garageMemoryWorkerRoot);
  const command = options.command || config.garageMemoryCommand;
  const applyTimeoutMs = options.applyTimeoutMs || config.memoryApplyTimeoutMs;
  const applyExecutor = options.applyExecutor || defaultApplyExecutor;
  const clock = options.clock || (() => new Date());
  const activeMutations = new Set();

  async function listProposals() {
    const proposalsDir = assertWithinRoot(memoryRoot, path.join(memoryRoot, "proposed_patches"));
    let entries;
    try {
      entries = await fs.readdir(proposalsDir, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw memoryError("proposal_list_failed", "Pending memory proposals are unavailable.", 503);
    }

    const items = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      let name;
      try {
        name = normalizeProposalName(entry.name);
      } catch {
        continue;
      }
      try {
        const source = await resolveExistingProposal(name, memoryRoot);
        const text = await fs.readFile(source.proposalPath, "utf8");
        items.push(proposalSummary(name, source.stat, text, memoryRoot));
      } catch (error) {
        if (error instanceof MemoryProposalError && error.code === "proposal_not_found") continue;
        throw error;
      }
    }
    return items.sort((left, right) =>
      String(right.modifiedAt).localeCompare(String(left.modifiedAt)) || left.name.localeCompare(right.name));
  }

  async function readProposal(name) {
    const source = await resolveExistingProposal(name, memoryRoot);
    let text;
    try {
      text = await fs.readFile(source.proposalPath, "utf8");
    } catch {
      throw memoryError("proposal_read_failed", "Memory proposal could not be read.", 503);
    }
    return {
      ...proposalSummary(source.safeName, source.stat, text, memoryRoot),
      body: proposalDocument(text, memoryRoot),
    };
  }

  async function withMutation(name, operation) {
    const safeName = normalizeProposalName(name);
    if (activeMutations.has(safeName)) {
      throw memoryError("proposal_mutation_in_progress", "A mutation is already running for this proposal.", 409);
    }
    activeMutations.add(safeName);
    try {
      return await operation(safeName);
    } finally {
      activeMutations.delete(safeName);
    }
  }

  async function applyProposal(name, input) {
    const safeName = normalizeProposalName(name);
    requireConfirmation(input, "APPLY", safeName);
    return withMutation(safeName, async () => {
      const source = await resolveExistingProposal(safeName, memoryRoot);
      let applyResult;
      try {
        applyResult = await applyExecutor({
          command,
          proposalName: safeName,
          proposalPath: source.proposalPath,
          memoryRoot,
          workerRoot,
          timeoutMs: applyTimeoutMs,
        });
      } catch (error) {
        const output = {
          stdout: sanitizedWorkerText(error?.stdout, memoryRoot),
          stderr: sanitizedWorkerText(error?.stderr, memoryRoot),
        };
        const timedOut = error?.code === "ETIMEDOUT" || error?.killed === true;
        throw memoryError(
          timedOut ? "proposal_apply_timeout" : "proposal_apply_failed",
          timedOut ? "Memory proposal apply timed out." : "Memory proposal could not be applied.",
          timedOut ? 504 : 500,
          output.stdout || output.stderr ? { workerOutput: output } : null,
        );
      }

      const stdout = sanitizedWorkerText(applyResult?.stdout, memoryRoot);
      const stderr = sanitizedWorkerText(applyResult?.stderr, memoryRoot);
      const touchedFiles = sanitizeTouchedFiles(
        applyResult?.touchedFiles || String(applyResult?.stdout || "").split(/\r?\n/),
        memoryRoot,
      );
      const reviewed = await archiveProposal(safeName, "applied", memoryRoot, clock);
      return {
        ok: true,
        status: "applied",
        proposal: safeName,
        touchedFiles,
        reviewed,
        workerOutput: { stdout, stderr },
      };
    });
  }

  async function neutralizeProposal(name, input) {
    const safeName = normalizeProposalName(name);
    requireConfirmation(input, "NEUTRALIZE", safeName);
    return withMutation(safeName, async () => ({
      ok: true,
      status: "neutralized",
      proposal: safeName,
      reviewed: await archiveProposal(safeName, "neutralized", memoryRoot, clock),
    }));
  }

  return {
    applyProposal,
    listProposals,
    neutralizeProposal,
    readProposal,
  };
}

function createMemoryProposalHandlers(options = {}) {
  const service = options.service || createMemoryProposalService(options);
  return {
    async listProposals() {
      try {
        return {
          status: 200,
          body: { ok: true, items: await service.listProposals(), degraded: false },
        };
      } catch (error) {
        if (!(error instanceof MemoryProposalError)) throw error;
        return {
          status: 200,
          body: {
            ok: true,
            items: [],
            degraded: true,
            error: {
              code: error.code,
              message: "Pending memory proposals are temporarily unavailable.",
            },
          },
        };
      }
    },
    async readProposal(name) {
      return {
        status: 200,
        body: { ok: true, item: await service.readProposal(name), degraded: false },
      };
    },
    async applyProposal(name, body) {
      return { status: 200, body: await service.applyProposal(name, body) };
    },
    async neutralizeProposal(name, body) {
      return { status: 200, body: await service.neutralizeProposal(name, body) };
    },
  };
}

const handlers = createMemoryProposalHandlers();

module.exports = {
  MemoryProposalError,
  applyProposal: handlers.applyProposal,
  createMemoryProposalHandlers,
  createMemoryProposalService,
  listProposals: handlers.listProposals,
  neutralizeProposal: handlers.neutralizeProposal,
  normalizeProposalName,
  parseProposalFrontmatter,
  parseProposalReviewWarnings,
  readProposal: handlers.readProposal,
  stripProposalFrontmatter,
};
