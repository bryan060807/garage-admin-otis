# Garage Admin Otis Principles

This guide defines the engineering posture for Garage Admin Otis. It applies to
the dashboard, its server routes, and every operator-facing workflow.

## Build From Evidence

- Prefer verified observations over inference. Label assumptions and gaps.
- Use one shared observation model so UI, reasoning, and action proposals refer
  to the same facts, timestamps, sources, and confidence boundaries.
- `Unknown` is a valid answer. Do not manufacture certainty from missing,
  stale, or conflicting evidence.
- Make the "Why" available for conclusions, recommendations, and blocked
  actions: show the supporting observations and the reasoning path.

## Keep Reasoning Safe and Reviewable

- Propose before executing. Every consequential action must be reviewable by an
  operator before it is sent to an upstream system.
- Make reasoning deterministic where practical: identical inputs should produce
  identical classifications, proposals, and validation results.
- Represent availability explicitly. Distinguish live evidence, preview data,
  and unavailable sources; never present one as another.
- Keep decision logic small, testable, and preferably pure. Isolate I/O and
  side effects from classification and proposal generation.

## Preserve Operator Control

- The operator has final authority. Otis informs, explains, and proposes; it
  does not silently take ownership of operational decisions.
- Treat every action as auditable. Record the proposal, supporting evidence,
  operator decision, execution result, and relevant timestamps without storing
  secrets.
- Make guardrails visible: state why an action is allowed, blocked, or requires
  additional evidence.

## Protect Boundaries

- Keep secrets server-side. Do not expose credentials, upstream authorization
  values, or sensitive diagnostic payloads to the browser, client state, or
  logs.
- Use narrow, allowlisted server-side integrations. Browser clients interact
  with same-origin application routes, not infrastructure credentials.
- Fail safely. If an upstream source is unavailable, preserve the distinction
  from live data and block proposals that require that source.

## Deliver Incrementally

- Prefer thin vertical slices: one observable operator outcome, end to end,
  before expanding breadth or abstraction.
- Add focused tests for pure reasoning, edge cases, unavailable evidence, and
  action gates. Verify side effects independently.
- Preserve existing contracts unless an intentional, documented change is
  required. Keep changes narrow and explain their operational impact.

