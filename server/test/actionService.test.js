const assert = require("node:assert/strict");
const test = require("node:test");

const { ActionDomainError, createActionService } = require("../src/actions/actionService");
const { InMemoryActionStore } = require("../src/actions/actionStore");

const proposalId = "11111111-1111-4111-8111-111111111111";
const evidenceRef = "trackmaster-api|service-health|live|2026-07-25T12:00:00.000Z";

function inventoryService(overrides = {}) {
  return {
    name: "trackmaster-api",
    host: "windows",
    inventory: {
      manager: "pm2",
      processName: "trackmaster-api",
    },
    runtime: {
      manager: "pm2",
      processName: "trackmaster-api",
    },
    capabilities: {
      restart: {
        supported: true,
        executor: "windows-local",
        mode: "pm2-restart",
        reason: null,
      },
    },
    ...overrides,
  };
}

function validInput(overrides = {}) {
  return {
    actionType: "restart-service",
    serviceName: "trackmaster-api",
    reason: "Observed readiness failures require operator review.",
    evidenceRefs: [evidenceRef],
    idempotencyKey: "restart-trackmaster-001",
    ...overrides,
  };
}

function harness(options = {}) {
  let now = options.now ?? Date.parse("2026-07-25T12:00:00.000Z");
  let eventNumber = 0;
  const items = options.items || [inventoryService()];
  const actionService = createActionService({
    store: options.store || new InMemoryActionStore(),
    serviceDiscovery: {
      async listUnifiedServices() {
        return { ok: true, items };
      },
    },
    clock: () => now,
    proposalTtlMs: options.proposalTtlMs || 30 * 60 * 1000,
    operatorId: options.operatorId || "configured-operator",
    operatorDisplayName: options.operatorDisplayName || "Configured Operator",
    idFactory: () => proposalId,
    eventIdFactory: () => `event-${++eventNumber}`,
  });
  return {
    actionService,
    advance(milliseconds) {
      now += milliseconds;
    },
  };
}

async function expectDomainError(promise, code, status) {
  await assert.rejects(
    promise,
    (error) => error instanceof ActionDomainError &&
      error.code === code &&
      (status === undefined || error.status === status),
  );
}

test("creates an evidence-backed volatile restart proposal from trusted inventory", async () => {
  const { actionService } = harness();
  const result = await actionService.createProposal(validInput());
  const proposal = result.proposal;

  assert.equal(result.replayed, false);
  assert.deepEqual(result.persistence, {
    kind: "in-memory",
    volatile: true,
    resetOnRestart: true,
    message: "Preview action state is volatile and resets when the control plane restarts.",
  });
  assert.equal(result.execution.available, false);
  assert.equal(proposal.id, proposalId);
  assert.equal(proposal.caseId, `case-${proposalId}`);
  assert.equal(proposal.actionType, "restart-service");
  assert.equal(proposal.serviceName, "trackmaster-api");
  assert.equal(proposal.targetHost, "windows");
  assert.equal(proposal.targetManager, "pm2");
  assert.equal(proposal.targetProcessName, "trackmaster-api");
  assert.equal(proposal.targetExecutor, "windows-local");
  assert.equal(proposal.state, "proposed");
  assert.equal(proposal.version, 1);
  assert.equal(proposal.expectedVersion, 1);
  assert.equal(proposal.authoritySource, "garage-operator-config");
  assert.equal(proposal.externalKernelRef, null);
  assert.equal(proposal.executionResult, null);
  assert.equal(proposal.verificationResult, null);
  assert.match(proposal.proposalFingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual(proposal.events.map((event) => event.eventType), ["proposal.created"]);
});

test("rejects unsupported action types, unknown services, and unsupported restart capabilities", async () => {
  await expectDomainError(
    harness().actionService.createProposal(validInput({ actionType: "run-command" })),
    "unsupported_action_type",
  );
  await expectDomainError(
    harness().actionService.createProposal(validInput({ serviceName: "missing-service" })),
    "unknown_service",
    404,
  );
  await expectDomainError(
    harness({
      items: [inventoryService({
        capabilities: {
          restart: {
            supported: false,
            executor: null,
            reason: "Restart is intentionally unavailable.",
          },
        },
      })],
    }).actionService.createProposal(validInput()),
    "restart_unsupported",
    409,
  );
});

test("requires bounded useful evidence, reason, and allowlisted fields", async () => {
  await expectDomainError(
    harness().actionService.createProposal(validInput({ evidenceRefs: [] })),
    "invalid_evidence_refs",
  );
  await expectDomainError(
    harness().actionService.createProposal(validInput({ evidenceRefs: Array.from({ length: 13 }, (_, index) => `evidence-${index}`) })),
    "invalid_evidence_refs",
  );
  await expectDomainError(
    harness().actionService.createProposal(validInput({ evidenceRefs: ["x".repeat(241)] })),
    "invalid_evidence_refs",
  );
  await expectDomainError(
    harness().actionService.createProposal(validInput({ reason: "too short" })),
    "invalid_reason",
  );
  await expectDomainError(
    harness().actionService.createProposal(validInput({ reason: "x".repeat(501) })),
    "invalid_reason",
  );
  await expectDomainError(
    harness().actionService.createProposal({ ...validInput(), command: "pm2 restart trackmaster-api" }),
    "unknown_fields",
  );
});

test("produces a deterministic fingerprint independent of evidence order", async () => {
  const first = await harness().actionService.createProposal(validInput({
    evidenceRefs: [evidenceRef, "trackmaster-api|bounded-logs|live|2026-07-25T12:00:01.000Z"],
  }));
  const second = await harness().actionService.createProposal(validInput({
    idempotencyKey: "restart-trackmaster-002",
    evidenceRefs: ["trackmaster-api|bounded-logs|live|2026-07-25T12:00:01.000Z", evidenceRef],
  }));
  assert.equal(first.proposal.proposalFingerprint, second.proposal.proposalFingerprint);
});

test("replays identical idempotent proposals and conflicts on changed material", async () => {
  const { actionService } = harness();
  const created = await actionService.createProposal(validInput());
  const replay = await actionService.createProposal(validInput());
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.proposal, created.proposal);
  await expectDomainError(
    actionService.createProposal(validInput({ reason: "A materially different observed reason is supplied." })),
    "idempotency_conflict",
    409,
  );
});

test("approves a current proposal once with optimistic concurrency and configured identity", async () => {
  const { actionService } = harness({
    operatorId: "operator-from-config",
    operatorDisplayName: "Operator From Config",
  });
  await actionService.createProposal(validInput());
  const result = await actionService.approveProposal(proposalId, {
    expectedVersion: 1,
    confirmation: `APPROVE ${proposalId}`,
    reviewNote: "Evidence reviewed.",
  });

  assert.equal(result.proposal.state, "approved");
  assert.equal(result.proposal.version, 2);
  assert.equal(result.proposal.expectedVersion, 2);
  assert.deepEqual(result.proposal.reviewedBy, {
    id: "operator-from-config",
    displayName: "Operator From Config",
  });
  assert.deepEqual(result.proposal.events.map((event) => event.eventType), [
    "proposal.created",
    "proposal.approved",
  ]);
  assert.equal(result.execution.available, false);

  await expectDomainError(
    actionService.approveProposal(proposalId, {
      expectedVersion: 2,
      confirmation: `APPROVE ${proposalId}`,
    }),
    "invalid_state_transition",
    409,
  );
});

test("rejects a proposal with an exact phrase and useful review note", async () => {
  const { actionService } = harness();
  await actionService.createProposal(validInput());
  const result = await actionService.rejectProposal(proposalId, {
    expectedVersion: 1,
    confirmation: `REJECT ${proposalId}`,
    reviewNote: "Evidence does not justify operator approval.",
  });

  assert.equal(result.proposal.state, "rejected");
  assert.equal(result.proposal.version, 2);
  assert.equal(result.proposal.reviewNote, "Evidence does not justify operator approval.");
  assert.equal(result.proposal.events[1].eventType, "proposal.rejected");
});

test("rejects wrong confirmation, stale versions, and missing rejection notes", async () => {
  const { actionService } = harness();
  await actionService.createProposal(validInput());
  await expectDomainError(
    actionService.approveProposal(proposalId, {
      expectedVersion: 1,
      confirmation: "APPROVE another-proposal",
    }),
    "invalid_confirmation",
  );
  await expectDomainError(
    actionService.approveProposal(proposalId, {
      expectedVersion: 9,
      confirmation: `APPROVE ${proposalId}`,
    }),
    "stale_version",
    409,
  );
  await expectDomainError(
    actionService.rejectProposal(proposalId, {
      expectedVersion: 1,
      confirmation: `REJECT ${proposalId}`,
      reviewNote: "no",
    }),
    "invalid_review_note",
  );
});

test("expires proposals through the injectable clock and blocks approval", async () => {
  const { actionService, advance } = harness({ proposalTtlMs: 60_000 });
  await actionService.createProposal(validInput());
  advance(60_001);
  await expectDomainError(
    actionService.approveProposal(proposalId, {
      expectedVersion: 1,
      confirmation: `APPROVE ${proposalId}`,
    }),
    "invalid_state_transition",
    409,
  );

  const result = await actionService.getProposal(proposalId);
  assert.equal(result.proposal.state, "expired");
  assert.equal(result.proposal.version, 2);
  assert.equal(result.proposal.events[1].eventType, "proposal.expired");
});

test("returned audit events are immutable snapshots and caller identity cannot be spoofed", async () => {
  const { actionService } = harness();
  const created = await actionService.createProposal(validInput());
  created.proposal.events[0].eventType = "tampered";
  created.proposal.events.push({ eventType: "forged" });
  const loaded = await actionService.getProposal(proposalId);
  assert.deepEqual(loaded.proposal.events.map((event) => event.eventType), ["proposal.created"]);

  await expectDomainError(
    actionService.approveProposal(proposalId, {
      expectedVersion: 1,
      confirmation: `APPROVE ${proposalId}`,
      reviewedBy: { id: "browser-spoof", displayName: "Browser Spoof" },
    }),
    "unknown_fields",
  );
});
