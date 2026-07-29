const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  MemoryProposalError,
  createMemoryProposalService,
} = require("../src/routes/memoryProposals");

const proposalName = "2026-07-29-memory-review.patch.md";

function proposalText(memoryRoot, overrides = {}) {
  const topic = overrides.topic || "memory-review";
  const sourceSession = overrides.sourceSession || path.join(memoryRoot, "logs", "sessions", "review.md");
  return `---
generated_at: '2026-07-29T10:30:00.000Z'
topic: ${topic}
source_session: ${sourceSession}
target_project: projects/active/project-garage-admin-memory-system.md
---

# PATCH PROPOSAL

## REVIEW_WARNINGS
- Confirm the target section still exists.
- Verify the task remains current.

## PROJECT_UPDATE
- Add the approved memory proposal workbench.
`;
}

async function temporaryMemoryRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "otis-memory-proposals-"));
}

async function writeProposal(memoryRoot, name = proposalName, text = proposalText(memoryRoot)) {
  const proposalsDir = path.join(memoryRoot, "proposed_patches");
  await fs.mkdir(proposalsDir, { recursive: true });
  await fs.writeFile(path.join(proposalsDir, name), text, "utf8");
}

async function expectMemoryError(promise, code, status) {
  await assert.rejects(
    promise,
    (error) => error instanceof MemoryProposalError &&
      error.code === code &&
      (status === undefined || error.status === status),
  );
}

test("an absent proposal directory is an empty pending queue", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  const service = createMemoryProposalService({ memoryRoot, workerRoot: memoryRoot });
  assert.deepEqual(await service.listProposals(), []);
});

test("lists valid proposals and ignores invalid files and directories", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  await fs.writeFile(path.join(memoryRoot, "proposed_patches", "notes.md"), "ignored", "utf8");
  await fs.writeFile(path.join(memoryRoot, "proposed_patches", ".gitkeep"), "", "utf8");
  await fs.mkdir(path.join(memoryRoot, "proposed_patches", "directory.patch.md"));

  const service = createMemoryProposalService({ memoryRoot, workerRoot: memoryRoot });
  const items = await service.listProposals();
  assert.equal(items.length, 1);
  assert.equal(items[0].name, proposalName);
  assert.equal(items[0].topic, "memory-review");
  assert.equal(items[0].sourceSession, "logs/sessions/review.md");
  assert.equal(items[0].targetProject, "projects/active/project-garage-admin-memory-system.md");
  assert.equal(items[0].warningCount, 2);
  assert.ok(items[0].sizeBytes > 0);
  assert.match(items[0].modifiedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("reads frontmatter metadata, complete sanitized document, and review warning text", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  const service = createMemoryProposalService({ memoryRoot, workerRoot: memoryRoot });

  const item = await service.readProposal(proposalName);
  assert.equal(item.generatedAt, "2026-07-29T10:30:00.000Z");
  assert.deepEqual(item.warnings, [
    "Confirm the target section still exists.",
    "Verify the task remains current.",
  ]);
  assert.match(item.body, /^---/);
  assert.match(item.body, /source_session: \[memory-root\][\\/]logs[\\/]sessions[\\/]review\.md/);
  assert.match(item.body, /## PROJECT_UPDATE/);
  assert.doesNotMatch(item.body, new RegExp(memoryRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
});

test("rejects invalid filenames and raw or encoded traversal attempts", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  const service = createMemoryProposalService({ memoryRoot, workerRoot: memoryRoot });

  for (const name of [
    "notes.md",
    "../outside.patch.md",
    "..\\outside.patch.md",
    "nested/outside.patch.md",
    "%2e%2e%2foutside.patch.md",
    "%252e%252e%255coutside.patch.md",
    "almost..outside.patch.md",
  ]) {
    await expectMemoryError(service.readProposal(name), "invalid_proposal_name", 400);
  }
});

test("apply and neutralize require exact filename-bound confirmations and reject unknown fields", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  const service = createMemoryProposalService({
    memoryRoot,
    workerRoot: memoryRoot,
    applyExecutor: async () => ({ touchedFiles: [] }),
  });

  await expectMemoryError(service.applyProposal(proposalName, {}), "confirmation_required", 400);
  await expectMemoryError(service.neutralizeProposal(proposalName, {}), "confirmation_required", 400);
  await expectMemoryError(
    service.applyProposal(proposalName, { confirmation: `APPLY ${proposalName}`, extra: true }),
    "unknown_fields",
    400,
  );
  assert.equal((await service.listProposals()).length, 1);
});

test("successful apply reports confined touched files and archives under reviewed applied", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  let executorInput;
  const service = createMemoryProposalService({
    memoryRoot,
    workerRoot: path.join(memoryRoot, "garage_memory_workers"),
    command: "fake-garage-memory",
    applyTimeoutMs: 30_000,
    applyExecutor: async (input) => {
      executorInput = input;
      return {
        touchedFiles: ["01_ACTIVE_CONTEXT.md", path.join(memoryRoot, "03_TASK_BOARD.md"), "..\\outside.md"],
        stdout: `${memoryRoot} token=should-not-escape`,
        stderr: "",
      };
    },
    clock: () => new Date("2026-07-29T12:34:56.000Z"),
  });

  const result = await service.applyProposal(proposalName, { confirmation: `APPLY ${proposalName}` });
  assert.equal(executorInput.command, "fake-garage-memory");
  assert.equal(executorInput.timeoutMs, 30_000);
  assert.equal(path.basename(executorInput.proposalPath), proposalName);
  assert.deepEqual(result.touchedFiles, ["01_ACTIVE_CONTEXT.md", "03_TASK_BOARD.md"]);
  assert.match(result.workerOutput.stdout, /^\[memory-root\] token=\[redacted\]$/);
  assert.equal(result.reviewed.relativePath, `reviewed_patches/applied/2026-07-29T12-34-56-000Z__${proposalName}`);
  await assert.rejects(fs.access(path.join(memoryRoot, "proposed_patches", proposalName)));
  assert.match(await fs.readFile(path.join(memoryRoot, result.reviewed.relativePath), "utf8"), /PATCH PROPOSAL/);
});

test("neutralize archives without invoking the apply executor", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  let applyCalls = 0;
  const service = createMemoryProposalService({
    memoryRoot,
    workerRoot: memoryRoot,
    applyExecutor: async () => { applyCalls += 1; },
    clock: () => new Date("2026-07-29T12:34:56.000Z"),
  });

  const result = await service.neutralizeProposal(proposalName, {
    confirmation: `NEUTRALIZE ${proposalName}`,
  });
  assert.equal(applyCalls, 0);
  assert.match(result.reviewed.relativePath, /^reviewed_patches\/neutralized\//);
  await assert.rejects(fs.access(path.join(memoryRoot, "proposed_patches", proposalName)));
  await fs.access(path.join(memoryRoot, result.reviewed.relativePath));
});

test("apply failure leaves the pending proposal intact", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  const service = createMemoryProposalService({
    memoryRoot,
    workerRoot: memoryRoot,
    applyExecutor: async () => {
      const error = new Error("fake failure");
      error.stderr = `${memoryRoot} secret=do-not-return`;
      throw error;
    },
  });

  await expectMemoryError(
    service.applyProposal(proposalName, { confirmation: `APPLY ${proposalName}` }),
    "proposal_apply_failed",
    500,
  );
  await fs.access(path.join(memoryRoot, "proposed_patches", proposalName));
  assert.equal((await service.listProposals()).length, 1);
});

test("archive naming retries safely when the timestamped destination already exists", async (t) => {
  const memoryRoot = await temporaryMemoryRoot();
  t.after(() => fs.rm(memoryRoot, { recursive: true, force: true }));
  await writeProposal(memoryRoot);
  const reviewedDir = path.join(memoryRoot, "reviewed_patches", "neutralized");
  await fs.mkdir(reviewedDir, { recursive: true });
  const occupiedName = `2026-07-29T12-34-56-000Z__${proposalName}`;
  await fs.writeFile(path.join(reviewedDir, occupiedName), "existing archive", "utf8");
  const service = createMemoryProposalService({
    memoryRoot,
    workerRoot: memoryRoot,
    clock: () => new Date("2026-07-29T12:34:56.000Z"),
  });

  const result = await service.neutralizeProposal(proposalName, {
    confirmation: `NEUTRALIZE ${proposalName}`,
  });
  assert.equal(result.reviewed.name, `2026-07-29T12-34-56-000Z__1__${proposalName}`);
  assert.equal(await fs.readFile(path.join(reviewedDir, occupiedName), "utf8"), "existing archive");
  await fs.access(path.join(memoryRoot, result.reviewed.relativePath));
});
