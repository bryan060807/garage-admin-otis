# Garage Admin Otis Roadmap

## Product direction

Otis is an evidence-driven operations partner, not a chatbot attached to an
admin panel. Its job is to help an operator understand what was observed,
what matters now, why it matters, and what safe next step to consider. Human
operators retain authority over operational actions.

This roadmap describes product direction, not a promise of currently available
APIs, storage, or upstream integrations. A milestone is complete only when its
acceptance criteria are met with real implementation and appropriate tests.

## Non-negotiable trust principles

- **Evidence first.** Facts, priorities, and recommendations must be grounded
  in observed evidence; absent evidence is not silently filled in.
- **One shared evidence model.** The UI, Otis, recommendations, and action
  records must refer to the same normalized evidence and metadata.
- **Proposal first.** Otis may recommend or prepare an action proposal; it does
  not execute, approve, or represent an action as successful.
- **State is explicit.** Every relevant surface distinguishes `live`,
  `preview`, and `unavailable`; preview is never presented as live evidence.
- **Explainability is a feature.** Operators can inspect the evidence and
  reasoning behind a priority or recommendation through a clear **Why** view.
- **Secrets stay server-side.** Credentials, upstream authorization, and
  protected connection details never enter browser storage or public config.
- **Operator control is auditable.** Proposals, approvals, executions, and
  verification outcomes require attributable records before they are treated as
  operational history.

## Now

### Completed — observed evidence foundation

Otis has an observation-oriented foundation for normalized service inventory,
health, and bounded logs, including source and observation-time metadata. The
preview fallback identifies unavailable live observation rather than fabricating
runtime facts.

**Completion evidence:** the current dashboard and focused tests use the
observed-evidence types and normalize live/preview inputs. This is not a claim
that every operational source is connected.

### Completed — OperatorContext and explainable priorities

The dashboard derives operator priorities from the current observed context and
shows the supporting evidence in a **Why** view. It can surface unavailable
evidence as a condition requiring inspection rather than an incident claim.

**Completion evidence:** `OperatorContext` builds priorities from normalized
service and log evidence, and focused tests cover live and preview cases.

### Next — shared observation and evidence model

Consolidate the evidence contract used by the dashboard, Otis, priorities,
recommendations, and action proposals. Each record should carry enough context
to answer what was observed, when, from which state/source, and what it refers
to.

**Acceptance criteria**

- The product uses one documented, typed internal evidence shape across these
  surfaces rather than parallel ad hoc representations.
- Evidence preserves source/state and observation time, and handles missing or
  unusable data as `unavailable`.
- A recommendation or proposal can reference the exact evidence it used.
- Focused tests cover live, preview, unavailable, and malformed input paths.

**Out of scope:** adding or asserting any new upstream data source; a durable
historical evidence store; autonomous remediation.

### Next — operator timeline

Present a chronological, evidence-backed view of the current operator story:
observations, proposals, approvals, executions, and verification when those
records exist. Empty or unavailable history remains explicit.

**Acceptance criteria**

- Timeline entries identify type, timestamp, state, actor/origin where known,
  and linked evidence or an explicit unavailable state.
- The UI does not show static/demo events as live operational history.
- An operator can navigate from a timeline entry to its evidence and Why view.
- Focused tests cover ordering, unavailable history, and mixed states.

**Out of scope:** reconstruction of prior shifts before durable records exist;
cross-system log aggregation; changing action execution behavior.

## Next

### Structured reasoning and recommendation cards

Move from free-form advice toward cards that separately state observed facts,
interpretation, recommendation, confidence, risk/unknowns, and the Why links.

**Acceptance criteria**

- Cards distinguish evidence-backed facts from recommendations and unknowns.
- Every displayed recommendation has evidence references and a visible Why path.
- No card claims approval, execution, or verification without a corresponding
  record.
- Graceful unavailable/preview rendering is covered by focused tests.

**Out of scope:** unrestricted natural-language control; automatic execution;
claiming diagnosis certainty from incomplete evidence.

### Approval, recent-actions, and journal integration

Join proposal-first recommendations with the existing operator workflow so an
operator can review the proposal, record a decision, and see a bounded recent
action/journal narrative when records are available.

**Acceptance criteria**

- A proposal records its target, rationale, linked evidence, requested action,
  and explicit approval state.
- Approval and execution/verification states are distinct and attributable.
- Recent actions and journal entries link back to their proposal and evidence.
- Missing integration data is labelled unavailable rather than simulated.

**Out of scope:** a new general-purpose ticketing system; bypassing the existing
approval gate; automatic rollback decisions.

### Session memory

Give Otis a bounded, operator-visible session memory for the current working
context: selected scope, evidence reviewed, questions asked, and proposals in
progress.

**Acceptance criteria**

- The session context is scoped, inspectable, and clearable by the operator.
- Otis uses only the current bounded session context plus supplied evidence.
- The UI distinguishes session context from durable operational history.
- Tests cover clear/reset behavior and no-evidence sessions.

**Out of scope:** silent long-term profiling; treating chat text as verified
evidence; cross-operator memory sharing without an explicit design and review.

### Confidence model

Make recommendation confidence legible and conservative, based on evidence
quality, freshness, completeness, and contradictions—not model tone.

**Acceptance criteria**

- Confidence has documented inputs and an explicit unavailable/insufficient
  state.
- The UI shows confidence alongside key limitations and evidence age/source.
- Low or insufficient confidence suppresses stronger action language.
- Tests cover stale, incomplete, conflicting, preview, and unavailable evidence.

**Out of scope:** representing confidence as a guarantee; opaque scoring;
automatically escalating authority because confidence is high.

## Later

### Historical reconstruction and time slider

After durable, attributable records exist, allow an operator to reconstruct a
past operational window and inspect how evidence, decisions, and outcomes
changed over time. Preserve the distinction between observed history and gaps.

### Staged autonomy

Only after the evidence, recommendation, approval, journal, and verification
loops are trustworthy, evaluate narrow, reversible autonomy stages. Start with
drafting and reminders, then tightly scoped operator-approved execution with
post-action verification. Each stage must have explicit authority boundaries,
rollback expectations, audit records, and a disable path.

## Delivery guardrails

- Ship thin vertical slices that improve operator trust before adding breadth.
- Validate behavior with focused unit/integration checks and clear UI state
  coverage; do not treat a successful chat response as operational validation.
- Keep any new external integration reviewable and server-side; document its
  unavailable behavior before treating it as a dependency.
- Revisit this roadmap when live runtime evidence changes the known constraints.
