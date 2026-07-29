import assert from "node:assert/strict";
import test from "node:test";

import {
  MEMORY_CENTER_TABS,
  OPERATION_NOTICE_MS,
  initialMemoryCenterState,
  memoryActionsDisabled,
  memoryCenterReducer,
  scheduleOperationNoticeDismissal,
} from "../app/memory-center-state.ts";
import { proposalImpactFiles } from "../app/memory-proposals.ts";

function proposal(name, overrides = {}) {
  return {
    name,
    topic: name.replace(/\.patch\.md$/, ""),
    generatedAt: "2026-07-29T10:00:00.000Z",
    modifiedAt: "2026-07-29T11:00:00.000Z",
    sourceSession: "logs/sessions/example.md",
    targetProject: "projects/active/project-garage-admin-memory-system.md",
    warnings: [],
    warningCount: 0,
    sizeBytes: 1024,
    ...overrides,
  };
}

function detail(name, overrides = {}) {
  return { ...proposal(name), body: "# PATCH PROPOSAL", ...overrides };
}

test("empty and populated pending queues retain honest state", () => {
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "refreshStarted",
    requestId: 1,
  });
  state = memoryCenterReducer(state, {
    type: "listLoaded",
    items: [],
    degraded: false,
    message: "",
  });
  assert.equal(state.loadState, "ready");
  assert.deepEqual(state.items, []);

  const item = proposal("alpha.patch.md");
  state = memoryCenterReducer(state, {
    type: "listLoaded",
    items: [item],
    degraded: false,
    message: "",
  });
  assert.deepEqual(state.items, [item]);
});

test("only the latest detail request may populate the selected proposal", () => {
  const alpha = proposal("alpha.patch.md");
  const beta = proposal("beta.patch.md");
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "selectionStarted",
    name: alpha.name,
    requestId: 1,
  });
  state = memoryCenterReducer(state, {
    type: "selectionStarted",
    name: beta.name,
    requestId: 2,
  });
  state = memoryCenterReducer(state, {
    type: "detailLoaded",
    detail: detail(alpha.name),
    requestId: 1,
  });
  assert.equal(state.selectedName, beta.name);
  assert.equal(state.detail, null);

  state = memoryCenterReducer(state, {
    type: "detailLoaded",
    detail: detail(beta.name),
    requestId: 2,
  });
  assert.equal(state.detail?.name, beta.name);
});

test("refresh clears stale selection and confirmation text before replacing the queue", () => {
  const item = detail("alpha.patch.md");
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "selectionStarted",
    name: item.name,
    requestId: 1,
  });
  state = memoryCenterReducer(state, { type: "detailLoaded", detail: item, requestId: 1 });
  state = memoryCenterReducer(state, { type: "setApplyConfirmation", value: `APPLY ${item.name}` });
  state = memoryCenterReducer(state, { type: "setNeutralizeConfirmation", value: `NEUTRALIZE ${item.name}` });
  state = memoryCenterReducer(state, { type: "refreshStarted", requestId: 2 });
  state = memoryCenterReducer(state, {
    type: "listLoaded",
    items: [],
    degraded: false,
    message: "",
  });
  assert.equal(state.selectedName, null);
  assert.equal(state.detail, null);
  assert.equal(state.applyConfirmation, "");
  assert.equal(state.neutralizeConfirmation, "");
  assert.equal(memoryActionsDisabled(state), true);
});

test("changing selection clears confirmation text and marks actions unavailable while loading", () => {
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "selectionStarted",
    name: "alpha.patch.md",
    requestId: 1,
  });
  state = memoryCenterReducer(state, { type: "setApplyConfirmation", value: "APPLY alpha.patch.md" });
  state = memoryCenterReducer(state, {
    type: "selectionStarted",
    name: "beta.patch.md",
    requestId: 2,
  });
  assert.equal(state.applyConfirmation, "");
  assert.equal(state.neutralizeConfirmation, "");
  assert.equal(memoryActionsDisabled(state), true);
});

test("mutation actions become disabled while a reviewed proposal is processing", () => {
  const item = detail("alpha.patch.md");
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "selectionStarted",
    name: item.name,
    requestId: 1,
  });
  state = memoryCenterReducer(state, { type: "detailLoaded", detail: item, requestId: 1 });
  assert.equal(memoryActionsDisabled(state), false);
  state = memoryCenterReducer(state, { type: "mutationStarted", kind: "apply" });
  assert.equal(memoryActionsDisabled(state), true);
});

test("successful operations display a dismissible notice and increment session-only counts", () => {
  const applied = {
    status: "applied",
    proposal: "alpha.patch.md",
    touchedFiles: ["01_ACTIVE_CONTEXT.md"],
    reviewedPath: "reviewed_patches/applied/example__alpha.patch.md",
    completedAt: "2026-07-29T12:00:00.000Z",
  };
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "mutationStarted",
    kind: "apply",
  });
  assert.equal(memoryActionsDisabled(state), true);
  state = memoryCenterReducer(state, { type: "mutationSucceeded", operation: applied });
  assert.equal(state.notice?.kind, "success");
  assert.equal(state.sessionApplied, 1);
  assert.equal(state.sessionNeutralized, 0);

  state = memoryCenterReducer(state, { type: "dismissNotice" });
  assert.equal(state.notice, null);
  assert.equal(state.lastOperation?.proposal, applied.proposal);
  assert.equal(state.sessionApplied, 1);

  state = memoryCenterReducer(state, {
    type: "mutationSucceeded",
    operation: {
      ...applied,
      status: "neutralized",
      proposal: "beta.patch.md",
      touchedFiles: [],
      reviewedPath: "reviewed_patches/neutralized/example__beta.patch.md",
    },
  });
  assert.equal(state.sessionApplied, 1);
  assert.equal(state.sessionNeutralized, 1);
});

test("operation errors remain visible until dismissed or superseded", () => {
  let state = memoryCenterReducer(initialMemoryCenterState, {
    type: "mutationFailed",
    message: "Apply failed safely.",
  });
  assert.deepEqual(state.notice, { kind: "error", message: "Apply failed safely." });
  state = memoryCenterReducer(state, { type: "dismissNotice" });
  assert.equal(state.notice, null);
});

test("successful operation notices schedule auto-dismiss at approximately eight seconds", () => {
  let capturedDelay = 0;
  let callback = null;
  const token = scheduleOperationNoticeDismissal(
    () => { callback = "dismissed"; },
    (scheduled, delay) => {
      capturedDelay = delay;
      scheduled();
      return 1;
    },
  );
  assert.equal(token, 1);
  assert.equal(capturedDelay, OPERATION_NOTICE_MS);
  assert.equal(callback, "dismissed");
});

test("history navigation is explicitly unavailable rather than presenting session data as durable history", () => {
  assert.deepEqual(
    MEMORY_CENTER_TABS.map(({ id, enabled }) => ({ id, enabled })),
    [
      { id: "pending", enabled: true },
      { id: "applied", enabled: false },
      { id: "neutralized", enabled: false },
    ],
  );
  assert.match(MEMORY_CENTER_TABS[1].note, /history coming next/i);
  assert.match(MEMORY_CENTER_TABS[2].note, /history coming next/i);
});

test("impact files come only from explicit target metadata and proposal file entries", () => {
  const item = detail("alpha.patch.md", {
    targetProject: "projects/active/project-alpha.md",
    body: `---
updates:
- file: 01_ACTIVE_CONTEXT.md
- file: 'projects/active/project-alpha.md'
- file: ../outside.md
---
# PATCH PROPOSAL`,
  });
  assert.deepEqual(proposalImpactFiles(item), [
    "projects/active/project-alpha.md",
    "01_ACTIVE_CONTEXT.md",
  ]);
});
