"use client";

import Link from "next/link";
import { useCallback, useEffect, useReducer, useRef } from "react";
import {
  normalizeMemoryProposalDetail,
  normalizeMemoryProposalList,
  normalizeMemoryProposalMutation,
  proposalImpactFiles,
  type MemoryProposalSummary,
} from "../memory-proposals";
import {
  MEMORY_CENTER_TABS,
  initialMemoryCenterState,
  memoryActionsDisabled,
  memoryCenterReducer,
  scheduleOperationNoticeDismissal,
  type MutationKind,
} from "../memory-center-state";
import styles from "./ProposalWorkbench.module.css";

function formatTimestamp(value: string | null) {
  if (!value) return "Not supplied";
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : value;
}

function formatActivity(value: string | null) {
  return value ? formatTimestamp(value) : "None this session";
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function riskLabel(proposal: MemoryProposalSummary) {
  return proposal.warningCount > 0 ? "Review" : "Routine";
}

async function responseError(response: Response) {
  try {
    const body = await response.json() as { error?: string };
    if (typeof body.error === "string") return body.error;
  } catch {
    // The same-origin proxy promises JSON. Retain a bounded transport fallback.
  }
  return `Request failed with status ${response.status}.`;
}

export default function ProposalWorkbench() {
  const [state, dispatch] = useReducer(memoryCenterReducer, initialMemoryCenterState);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailRequestIdRef = useRef(0);

  const invalidateDetailRequest = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    detailRequestIdRef.current += 1;
    return detailRequestIdRef.current;
  }, []);

  const refresh = useCallback(async () => {
    const requestId = invalidateDetailRequest();
    dispatch({ type: "refreshStarted", requestId });
    try {
      const response = await fetch("/api/memory/patch-proposals", {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) throw new Error(await responseError(response));
      const normalized = normalizeMemoryProposalList(await response.json());
      if (!normalized) throw new Error("Memory proposal list returned an invalid response.");
      dispatch({
        type: "listLoaded",
        items: normalized.items,
        degraded: normalized.degraded,
        message: normalized.error || "",
      });
    } catch (error) {
      dispatch({
        type: "listFailed",
        message: error instanceof Error ? error.message : "Memory proposals are unavailable.",
      });
    }
  }, [invalidateDetailRequest]);

  useEffect(() => {
    const timer = window.setTimeout(() => refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => () => {
    detailAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (state.notice?.kind !== "success") return;
    const timer = scheduleOperationNoticeDismissal(() => {
      dispatch({ type: "dismissNotice" });
    });
    return () => clearTimeout(timer);
  }, [state.notice]);

  const selectProposal = useCallback(async (proposal: MemoryProposalSummary) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const requestId = ++detailRequestIdRef.current;
    dispatch({ type: "selectionStarted", name: proposal.name, requestId });

    try {
      const response = await fetch(`/api/memory/patch-proposals/${encodeURIComponent(proposal.name)}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await responseError(response));
      const normalized = normalizeMemoryProposalDetail(await response.json());
      if (!normalized || normalized.name !== proposal.name) {
        throw new Error("Memory proposal detail returned an invalid response.");
      }
      if (controller.signal.aborted || requestId !== detailRequestIdRef.current) return;
      dispatch({ type: "detailLoaded", detail: normalized, requestId });
    } catch (error) {
      if (controller.signal.aborted || requestId !== detailRequestIdRef.current) return;
      dispatch({
        type: "detailFailed",
        requestId,
        message: error instanceof Error ? error.message : "Memory proposal detail is unavailable.",
      });
    } finally {
      if (requestId === detailRequestIdRef.current) detailAbortRef.current = null;
    }
  }, []);

  const mutate = useCallback(async (kind: MutationKind) => {
    if (!state.detail || state.mutation) return;
    const proposalName = state.detail.name;
    const action = kind === "apply" ? "APPLY" : "NEUTRALIZE";
    const confirmation = kind === "apply"
      ? state.applyConfirmation
      : state.neutralizeConfirmation;
    if (confirmation !== `${action} ${proposalName}`) return;

    dispatch({ type: "mutationStarted", kind });
    try {
      const response = await fetch(
        `/api/memory/patch-proposals/${encodeURIComponent(proposalName)}/${kind}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ confirmation }),
        },
      );
      if (!response.ok) throw new Error(await responseError(response));
      const normalized = normalizeMemoryProposalMutation(await response.json());
      if (!normalized || normalized.proposal !== proposalName) {
        throw new Error("Memory proposal mutation returned an invalid response.");
      }
      invalidateDetailRequest();
      dispatch({
        type: "mutationSucceeded",
        operation: { ...normalized, completedAt: new Date().toISOString() },
      });
      await refresh();
    } catch (error) {
      invalidateDetailRequest();
      dispatch({
        type: "mutationFailed",
        message: `${error instanceof Error ? error.message : "Memory proposal mutation failed."} Selection was cleared; refresh and re-open the proposal before retrying.`,
      });
      await refresh();
    } finally {
      dispatch({ type: "mutationEnded" });
    }
  }, [invalidateDetailRequest, refresh, state]);

  const detail = state.detail;
  const impactFiles = detail ? proposalImpactFiles(detail) : [];
  const applyPhrase = detail ? `APPLY ${detail.name}` : "";
  const neutralizePhrase = detail ? `NEUTRALIZE ${detail.name}` : "";
  const actionsDisabled = memoryActionsDisabled(state);
  const pendingCount = state.loadState === "loading" ? "—" : String(state.items.length);
  const queueEmpty = state.loadState === "ready" && state.items.length === 0;

  return <main className={styles.shell}>
    <header className={styles.header}>
      <div className={styles.titleBlock}>
        <span>GARAGE ADMIN · DURABLE OPERATIONAL MEMORY</span>
        <h1>MEMORY CENTER</h1>
        <p>Review proposed updates to Garage Admin memory before anything changes.</p>
      </div>
      <nav aria-label="Memory Center navigation">
        <Link href="/">← OPERATOR WORKSPACE</Link>
        <button
          type="button"
          onClick={() => refresh()}
          disabled={state.mutation !== null || state.loadState === "loading"}
          aria-label="Refresh pending memory proposals"
        >
          {state.loadState === "loading" ? "REFRESHING…" : "↻ MANUAL REFRESH"}
        </button>
      </nav>
    </header>

    <section className={styles.statusGrid} aria-label="Memory Center session status">
      <article><span>PENDING</span><strong>{pendingCount}</strong><small>CURRENT QUEUE</small></article>
      <article><span>APPLIED</span><strong>{state.sessionApplied}</strong><small>THIS SESSION</small></article>
      <article><span>NEUTRALIZED</span><strong>{state.sessionNeutralized}</strong><small>THIS SESSION</small></article>
      <article className={styles.lastActivity}>
        <span>LAST ACTIVITY</span>
        <strong>{formatActivity(state.lastOperation?.completedAt || null)}</strong>
        <small>{state.lastOperation ? `${state.lastOperation.status.toUpperCase()} · THIS SESSION` : "NO COMPLETED OPERATION"}</small>
      </article>
    </section>

    <section className={styles.inboxNav} aria-label="Memory proposal inbox">
      <div className={styles.tabList} role="tablist" aria-label="Memory proposal states">
        {MEMORY_CENTER_TABS.map((tab) => <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === "pending"}
          aria-disabled={!tab.enabled}
          disabled={!tab.enabled}
          className={tab.id === "pending" ? styles.activeTab : ""}
        >
          <b>{tab.label}{tab.id === "pending" ? ` · ${pendingCount}` : ""}</b>
          <small>{tab.note}</small>
        </button>)}
      </div>
      <aside className={styles.scopeNote}>
        <b>MEMORY PROPOSALS</b> are durable Markdown changes. <b>ACTION PROPOSALS</b> are volatile operational reviews managed in the operator workspace.
      </aside>
    </section>

    <div className={styles.noticeRegion} aria-live="polite" aria-atomic="true">
      {state.notice?.kind === "success" && <section className={styles.operationPanel}>
        <div>
          <span>LAST OPERATION</span>
          <strong>{state.notice.operation.status === "applied" ? "Applied" : "Neutralized"}</strong>
        </div>
        <dl>
          <div><dt>PROPOSAL</dt><dd>{state.notice.operation.proposal}</dd></div>
          <div><dt>COMPLETED</dt><dd>{formatTimestamp(state.notice.operation.completedAt)}</dd></div>
          <div><dt>REVIEWED ARCHIVE</dt><dd>{state.notice.operation.reviewedPath}</dd></div>
          {state.notice.operation.status === "applied" && <div><dt>TOUCHED FILES</dt><dd>{state.notice.operation.touchedFiles.length ? state.notice.operation.touchedFiles.join(", ") : "Worker reported none."}</dd></div>}
        </dl>
        <button type="button" onClick={() => dispatch({ type: "dismissNotice" })} aria-label="Dismiss last operation">DISMISS</button>
      </section>}
      {state.notice?.kind === "error" && <section className={styles.errorPanel} role="alert">
        <div><span>OPERATION FAILED</span><p>{state.notice.message}</p></div>
        <button type="button" onClick={() => dispatch({ type: "dismissNotice" })} aria-label="Dismiss operation error">DISMISS</button>
      </section>}
    </div>

    <div className={styles.workspace} aria-busy={state.loadState === "loading" || state.mutation !== null}>
      <aside className={styles.queue} aria-labelledby="pending-heading">
        <header>
          <div><span>OPERATOR INBOX</span><h2 id="pending-heading">Pending proposals</h2></div>
          <strong>{pendingCount}</strong>
        </header>
        {state.loadState === "loading" && <p className={styles.stateMessage} role="status">Loading pending proposals…</p>}
        {state.loadState === "degraded" && <p className={styles.degraded} role="status">Degraded: {state.listMessage || "The proposal root is temporarily unavailable."}</p>}
        {state.loadState === "error" && <p className={styles.inlineError} role="alert">{state.listMessage}</p>}
        {queueEmpty && <p className={styles.stateMessage}>Queue clear. No pending proposals require review.</p>}
        <div className={styles.list} role="list">
          {state.items.map((proposal) => <div key={proposal.name} role="listitem">
            <button
              type="button"
              className={state.selectedName === proposal.name ? styles.selected : ""}
              onClick={() => selectProposal(proposal)}
              disabled={state.mutation !== null || state.loadState === "loading"}
              aria-current={state.selectedName === proposal.name ? "true" : undefined}
              aria-label={`Review ${proposal.topic}, ${proposal.warningCount} warnings`}
            >
              <span className={styles.rowBadges}>
                <b className={proposal.warningCount ? styles.reviewRisk : styles.routineRisk}>{riskLabel(proposal)}</b>
                <em>{proposal.warningCount} {proposal.warningCount === 1 ? "warning" : "warnings"}</em>
                {state.selectedName === proposal.name && <em>Selected</em>}
              </span>
              <strong>{proposal.topic}</strong>
              <code>{proposal.name}</code>
              <dl>
                <div><dt>GENERATED</dt><dd>{formatTimestamp(proposal.generatedAt)}</dd></div>
                <div><dt>TARGET</dt><dd>{proposal.targetProject || "Not supplied"}</dd></div>
                <div><dt>SIZE</dt><dd>{formatSize(proposal.sizeBytes)}</dd></div>
              </dl>
            </button>
          </div>)}
        </div>
      </aside>

      <section className={styles.review} aria-labelledby="review-heading">
        {state.loadState === "loading" && <EmptyReview title="Refreshing proposal queue" message="Selection is cleared while the current queue is verified." />}
        {state.loadState === "error" && <EmptyReview title="Proposal queue unavailable" message={state.listMessage} onRefresh={refresh} />}
        {state.loadState === "degraded" && !detail && <EmptyReview title="Proposal queue degraded" message={state.listMessage || "Pending proposals cannot be reviewed safely right now."} onRefresh={refresh} />}
        {queueEmpty && <EmptyReview
          title="No pending proposals"
          message="The review queue is clear. No durable memory change is waiting for an operator decision."
          operation={state.lastOperation}
          onRefresh={refresh}
        />}
        {state.loadState === "ready" && state.items.length > 0 && state.detailState === "idle" && <EmptyReview
          title="Select a proposal to review"
          message="Complete detail is loaded independently so you can decide whether this memory change should happen."
        />}
        {state.detailState === "loading" && <EmptyReview title="Loading complete proposal" message="Review actions remain unavailable until the selected document is verified." loading />}
        {state.detailState === "error" && <EmptyReview title="Proposal detail unavailable" message={state.detailMessage} onRefresh={refresh} />}
        {detail && state.detailState === "ready" && <>
          <header className={styles.reviewHeader}>
            <div><span>DECISION REQUIRED</span><h2 id="review-heading">Should this memory change happen?</h2><p>{detail.topic}</p></div>
            <strong>{riskLabel(detail)} · {detail.warningCount} {detail.warningCount === 1 ? "warning" : "warnings"}</strong>
          </header>

          <section className={styles.detailSection} aria-labelledby="overview-heading">
            <h3 id="overview-heading">Overview</h3>
            <dl className={styles.metadata}>
              <div><dt>TOPIC</dt><dd>{detail.topic}</dd></div>
              <div><dt>FILENAME</dt><dd>{detail.name}</dd></div>
              <div><dt>GENERATED</dt><dd>{formatTimestamp(detail.generatedAt)}</dd></div>
              <div><dt>MODIFIED</dt><dd>{formatTimestamp(detail.modifiedAt)}</dd></div>
              <div><dt>SOURCE SESSION</dt><dd>{detail.sourceSession || "Not supplied"}</dd></div>
              <div><dt>TARGET PROJECT</dt><dd>{detail.targetProject || "Not supplied"}</dd></div>
              <div><dt>FILE SIZE</dt><dd>{formatSize(detail.sizeBytes)}</dd></div>
            </dl>
          </section>

          <section className={styles.detailSection} aria-labelledby="impact-heading">
            <h3 id="impact-heading">Impact</h3>
            <p>Files explicitly identified by proposal metadata or update entries:</p>
            {impactFiles.length
              ? <ul className={styles.impactList}>{impactFiles.map((file) => <li key={file}><code>{file}</code></li>)}</ul>
              : <p className={styles.noImpact}>No target memory files could be derived safely. Review the proposal body before deciding.</p>}
          </section>

          <section className={`${styles.detailSection} ${detail.warningCount ? styles.warnings : styles.noWarnings}`} aria-labelledby="warnings-heading">
            <h3 id="warnings-heading">Warnings · {detail.warningCount}</h3>
            {detail.warnings.length === 0
              ? <p>Routine review: no warning text was supplied.</p>
              : <ul>{detail.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul>}
          </section>

          <section className={`${styles.detailSection} ${styles.document}`} aria-labelledby="body-heading">
            <header><div><h3 id="body-heading">Proposal Body</h3><span>READ-ONLY MARKDOWN · MEMORY ROOT SANITIZED</span></div></header>
            <pre tabIndex={0}>{detail.body}</pre>
          </section>

          <section className={`${styles.detailSection} ${styles.actions}`} aria-labelledby="actions-heading">
            <header><h3 id="actions-heading">Review Actions</h3><p>Both actions require exact, filename-bound confirmation.</p></header>
            <div className={styles.actionGrid}>
              <article>
                <h4>Apply approved patch</h4>
                <p>Runs the Garage Memory worker. Active memory files may change, then this proposal is archived under <code>reviewed_patches/applied</code>.</p>
                <label htmlFor="apply-confirmation">TYPE EXACTLY <code id="apply-phrase">{applyPhrase}</code></label>
                <input
                  id="apply-confirmation"
                  value={state.applyConfirmation}
                  onChange={(event) => dispatch({ type: "setApplyConfirmation", value: event.target.value })}
                  disabled={state.mutation !== null}
                  aria-describedby="apply-phrase"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  disabled={actionsDisabled || state.applyConfirmation !== applyPhrase}
                  onClick={() => mutate("apply")}
                >
                  {state.mutation === "apply" ? "APPLYING…" : "APPLY APPROVED PATCH"}
                </button>
              </article>
              <article className={styles.neutralize}>
                <h4>Neutralize proposal <small>Informally: nuke without deletion</small></h4>
                <p>Does not apply the memory change. The proposal is retained under <code>reviewed_patches/neutralized</code>, never permanently deleted.</p>
                <label htmlFor="neutralize-confirmation">TYPE EXACTLY <code id="neutralize-phrase">{neutralizePhrase}</code></label>
                <input
                  id="neutralize-confirmation"
                  value={state.neutralizeConfirmation}
                  onChange={(event) => dispatch({ type: "setNeutralizeConfirmation", value: event.target.value })}
                  disabled={state.mutation !== null}
                  aria-describedby="neutralize-phrase"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  disabled={actionsDisabled || state.neutralizeConfirmation !== neutralizePhrase}
                  onClick={() => mutate("neutralize")}
                >
                  {state.mutation === "neutralize" ? "NEUTRALIZING…" : "NEUTRALIZE PROPOSAL"}
                </button>
              </article>
            </div>
          </section>
        </>}
      </section>
    </div>

    <footer className={styles.comingNext}>COMING NEXT · Durable history · Diff view · Search · Timeline</footer>
  </main>;
}

function EmptyReview({
  title,
  message,
  operation,
  onRefresh,
  loading = false,
}: {
  title: string;
  message: string;
  operation?: { status: string; proposal: string; completedAt: string } | null;
  onRefresh?: () => void;
  loading?: boolean;
}) {
  return <div className={styles.emptyReview} role={loading ? "status" : undefined}>
    <span>{loading ? "VERIFYING" : "MEMORY CENTER"}</span>
    <h2 id="review-heading">{title}</h2>
    <p>{message}</p>
    {operation && <dl>
      <div><dt>LAST COMPLETED</dt><dd>{operation.status === "applied" ? "Applied" : "Neutralized"}</dd></div>
      <div><dt>PROPOSAL</dt><dd>{operation.proposal}</dd></div>
      <div><dt>TIME</dt><dd>{formatTimestamp(operation.completedAt)}</dd></div>
    </dl>}
    {onRefresh && <button type="button" onClick={onRefresh}>REFRESH PENDING QUEUE</button>}
  </div>;
}
