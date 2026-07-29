"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import OtisConversation from "./OtisConversation";
import type { OtisActivity } from "./otis-voice";
import { actionConfirmation, APPROVED_EXECUTION_UNAVAILABLE, normalizeActionProposal, normalizeActionProposals, VOLATILE_ACTION_WARNING, type ActionProposal } from "./action-proposals";
import { observationId } from "./observation";
import { createBriefing, normalizeHealth, normalizeLogs, normalizeServiceInventory, previewInventory, previewLogs, type Condition, type ObservedLogs, type ObservedService } from "./observed-evidence";
import { buildOperatorContext, type OperatorPriority } from "./operator-context";
import { createObservationInspectorSnapshot, isObservationInspectorEnabled, observationKey, type ObservationInspectorSnapshot } from "./observation-inspector";

type Service = ObservedService;

type Phase = "Observed" | "Evidence Collected" | "Proposed" | "Human Review" | "Approved or Rejected";
type EvidenceTab = "LOGS" | "HEALTH" | "CONFIG" | "DEPENDENCIES" | "RESTARTS";
type Overlay = "repair" | "settings" | "tools" | null;

const PHASES: Phase[] = ["Observed", "Evidence Collected", "Proposed", "Human Review", "Approved or Rejected"];
const INITIAL_PREVIEW_OBSERVED_AT = "1970-01-01T00:00:00.000Z";

function serviceCondition(service: Service): Condition {
  return service.health.status;
}

function conditionLabel(condition: Condition) {
  return condition === "watch" ? "AFFECTED" : condition.toUpperCase();
}

export default function Home() {
  const [services, setServices] = useState<Service[]>(() => previewInventory(INITIAL_PREVIEW_OBSERVED_AT));
  const [selectedName, setSelectedName] = useState("live-inventory-unavailable");
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [evidenceTab, setEvidenceTab] = useState<EvidenceTab>("LOGS");
  const [phaseIndex, setPhaseIndex] = useState(0);
  const [toast, setToast] = useState("");
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalReason, setProposalReason] = useState("");
  const [proposalIdempotencyKey, setProposalIdempotencyKey] = useState("");
  const [proposals, setProposals] = useState<ActionProposal[]>([]);
  const [reviewingProposal, setReviewingProposal] = useState<ActionProposal | null>(null);
  const [reviewDecision, setReviewDecision] = useState<"approve" | "reject">("approve");
  const [reviewConfirmation, setReviewConfirmation] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [toolMode, setToolMode] = useState<"inspection" | "repair">("inspection");
  const [otisOpen, setOtisOpen] = useState(false);
  const [otisActivity, setOtisActivity] = useState<OtisActivity>("idle");
  const [GarageSceneComponent, setGarageSceneComponent] = useState<ComponentType<{ services: Service[]; selectedName: string; onSelect: (name: string) => void; onOtisClick: () => void; otisActivity: OtisActivity }> | null>(null);
  const [logs, setLogs] = useState<ObservedLogs>(() => previewLogs(INITIAL_PREVIEW_OBSERVED_AT));

  const selected = useMemo(() => services.find((service) => service.name === selectedName) || services[0], [services, selectedName]);
  const attention = useMemo(() => services.filter((service) => serviceCondition(service) !== "healthy"), [services]);
  const healthyCount = services.length - attention.length;
  const hasAffectedDependency = selected.dependencies?.some((name) => serviceCondition(services.find((service) => service.name === name) || selected) !== "healthy");
  const briefing = useMemo(() => createBriefing(services), [services]);
  const selectedLogs = logs.serviceName === selected.name ? logs : previewLogs(selected.observedAt, selected.name);
  const operatorContext = useMemo(() => buildOperatorContext(services, selected.name, selectedLogs), [services, selected.name, selectedLogs]);
  const observationInspector = useMemo(() => createObservationInspectorSnapshot(services, selectedLogs, operatorContext), [services, selectedLogs, operatorContext]);
  const showObservationInspector = isObservationInspectorEnabled(process.env.NODE_ENV);
  const restartCapability = selected.capabilities.restart;
  const selectedEvidenceRefs = useMemo(() => {
    const references = [observationId(selected.observation), observationId(selected.health.observation)];
    if (selectedLogs.serviceName === selected.name && selectedLogs.source === "live") {
      references.push(observationId(selectedLogs.observation));
    }
    return Array.from(new Set(references));
  }, [selected, selectedLogs]);
  const proposedCount = proposals.filter((proposal) => proposal.state === "proposed").length;

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/services", { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      const data = await response.json();
      const items = normalizeServiceInventory(data, { source: "live", observedAt: new Date().toISOString() });
      if (!items) throw new Error("malformed");
      setServices(items);
      setSelectedName((current) => items.some((item) => item.name === current) ? current : items[0].name);
      setConnected(true);
      flash("Live inventory inspected — evidence refreshed");
    } catch {
      setConnected(false);
      const observedAt = new Date().toISOString();
      setServices(previewInventory(observedAt));
      setSelectedName("live-inventory-unavailable");
      setLogs(previewLogs(observedAt));
    } finally {
      setLoading(false);
    }
  }, [flash]);

  const refreshProposals = useCallback(async () => {
    try {
      const response = await fetch("/api/actions/proposals", { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      const items = normalizeActionProposals(await response.json());
      if (!items) throw new Error("malformed");
      setProposals(items);
    } catch {
      setProposals([]);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refresh();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    const timer = window.setTimeout(() => refreshProposals(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshProposals]);

  useEffect(() => {
    let active = true;
    import("./GarageScene").then((module) => {
      if (active) setGarageSceneComponent(() => module.default);
    });
    return () => { active = false; };
  }, []);

  async function fetchLogs() {
    setEvidenceTab("LOGS");
    try {
      const response = await fetch(`/api/services/${encodeURIComponent(selected.name)}/logs`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      const observedLogs = normalizeLogs(data, { source: "live", observedAt: new Date().toISOString() }, selected.name);
      if (!observedLogs) throw new Error();
      setLogs({ ...observedLogs, serviceName: selected.name });
      flash("Bounded log evidence attached");
    } catch {
      flash("Showing retained preview evidence — live logs unavailable");
    }
  }

  async function runHealthCheck() {
    flash(`Inspecting ${selected.displayName}…`);
    try {
      const response = await fetch(`/api/services/${encodeURIComponent(selected.name)}/health`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const health = normalizeHealth(await response.json(), { source: "live", observedAt: new Date().toISOString() }, selected.name);
      if (!health) throw new Error();
      setServices((current) => current.map((service) => service.name === selected.name ? { ...service, health, source: "live", observedAt: health.observedAt } : service));
      flash("Observed health evidence attached");
    } catch {
      window.setTimeout(() => flash("Inspection complete — preview evidence unchanged"), 500);
    }
  }

  function openRestartProposal() {
    if (!connected || !restartCapability.supported) return;
    setProposalReason("");
    setProposalIdempotencyKey(crypto.randomUUID());
    setProposalOpen(true);
  }

  async function proposeRestart() {
    if (!connected || !restartCapability.supported || proposalReason.trim().length < 12) return;
    setActionLoading(true);
    try {
      const response = await fetch("/api/actions/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionType: "restart-service",
          serviceName: selected.name,
          reason: proposalReason,
          evidenceRefs: selectedEvidenceRefs,
          idempotencyKey: proposalIdempotencyKey,
        }),
      });
      if (!response.ok) throw new Error();
      const payload = await response.json() as { proposal?: unknown };
      const proposal = normalizeActionProposal(payload.proposal);
      if (!proposal) throw new Error();
      setProposals((current) => [proposal, ...current.filter((item) => item.id !== proposal.id)]);
      setProposalOpen(false);
      setPhaseIndex(2);
      flash("Restart proposal created — human review is required");
    } catch {
      flash("Proposal could not reach the guarded action queue");
    } finally {
      setActionLoading(false);
    }
  }

  function openReview(proposal: ActionProposal) {
    setReviewingProposal(proposal);
    setReviewDecision("approve");
    setReviewConfirmation("");
    setReviewNote("");
    setPhaseIndex(3);
  }

  async function submitReview() {
    if (!reviewingProposal || reviewingProposal.state !== "proposed") return;
    const expected = actionConfirmation(reviewDecision, reviewingProposal.id);
    if (reviewConfirmation !== expected || (reviewDecision === "reject" && reviewNote.trim().length < 8)) return;
    setActionLoading(true);
    try {
      const response = await fetch(`/api/actions/proposals/${reviewingProposal.id}/${reviewDecision}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: reviewingProposal.version,
          confirmation: reviewConfirmation,
          ...(reviewDecision === "reject" || reviewNote.trim() ? { reviewNote } : {}),
        }),
      });
      if (!response.ok) throw new Error();
      const payload = await response.json() as { proposal?: unknown };
      const proposal = normalizeActionProposal(payload.proposal);
      if (!proposal) throw new Error();
      setProposals((current) => current.map((item) => item.id === proposal.id ? proposal : item));
      setReviewingProposal(null);
      setPhaseIndex(4);
      flash(proposal.state === "approved" ? APPROVED_EXECUTION_UNAVAILABLE : "Proposal rejected — no action was executed");
    } catch {
      await refreshProposals();
      flash("Review was not recorded; refresh the proposal version and try again");
    } finally {
      setActionLoading(false);
    }
  }

  function saveSettings() { setOverlay(null); refresh(); }

  function selectService(service: Service) {
    setSelectedName(service.name);
    setEvidenceTab("HEALTH");
  }

  return (
    <main className="garage-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">GA</span>
          <div><strong>OTIS <i>CONSOLE</i></strong><small>OPERATOR WORKSPACE · BAY 02</small></div>
        </div>
        <div className="shift-state">
          <span className={`signal ${attention.length ? "amber" : "green"}`} />
          <div><b>{attention.length ? `${attention.length} ITEMS NEED ATTENTION` : "SHIFT NORMAL"}</b><small>{connected ? "LIVE SYSTEM EVIDENCE" : "SAFE PREVIEW DATA"}</small></div>
        </div>
        <div className="top-actions">
          <Link href="/proposals">MEMORY CENTER</Link>
          <button onClick={refresh}>{loading ? "INSPECTING…" : "↻ INSPECT SHIFT"}</button>
          <button className="icon-button" onClick={() => setOverlay("settings")} aria-label="Connection settings">SET</button>
        </div>
      </header>

      <section className="shift-strip" aria-label="Current shift summary">
        <div><span>SHIFT</span><b>A · 08:00–16:00</b></div>
        <div><span>ACTION QUEUE</span><b>{proposals.length}</b></div>
        <div><span>AWAITING REVIEW</span><b>{proposedCount}</b></div>
        <div><span>EXECUTION</span><b>UNAVAILABLE</b></div>
        <div className="policy-stamp">OBSERVE <i>→</i> PROPOSE <i>→</i> HUMAN REVIEW <i>→</i> APPROVE OR REJECT</div>
      </section>

      <div className="workspace">
        <aside className="service-bays panel">
          <div className="panel-heading">
            <div><p className="eyebrow">MACHINE FLOOR</p><h1>Service Bays</h1></div>
            <span className="inspection-stamp">{healthyCount}/{services.length}<small>INSPECTED</small></span>
          </div>
          <p className="section-note">Healthy machines stay quiet. Changed or affected equipment moves to the front.</p>
          <div className="bay-list">
            {services.map((service) => {
              const condition = serviceCondition(service);
              return (
                <button key={service.name} className={`service-bay ${condition} ${selected.name === service.name ? "selected" : ""}`} onClick={() => selectService(service)}>
                  <span className="bay-rail"><i /></span>
                  <span className="service-main"><small>BAY {String(services.indexOf(service) + 1).padStart(2, "0")} · {service.host.toUpperCase()}</small><b>{service.displayName}</b><em>{service.activity || "No observed activity"}</em></span>
                  <span className="service-meta"><strong>{conditionLabel(condition)}</strong><small>{service.runtime?.uptime || "runtime unavailable"}</small></span>
                </button>
              );
            })}
          </div>
          <button className="all-machines" onClick={() => flash(`${services.length} machines accounted for across Windows and Fedora`)}>VIEW FULL MACHINE INVENTORY <span>→</span></button>
        </aside>

        <section className="operations-column">
          <article className="active-order panel">
            <div className="work-order-head">
              <div className="work-tag"><span>OBSERVATION MODE</span><b>NO LIVE INCIDENT</b></div>
              <div><p className="eyebrow">SELECTED SERVICE / {selected.host.toUpperCase()}</p><h2>Evidence review before action</h2><p>Incident, restart, and repair claims are unavailable until supported by observed live evidence.</p></div>
              <div className="work-order-actions">
                <button
                  className="record-button propose-restart-button"
                  onClick={openRestartProposal}
                  disabled={!connected || !restartCapability.supported}
                  title={!connected ? "Restart proposals require live inventory." : restartCapability.reason || "Create an evidence-backed restart proposal."}
                >
                  PROPOSE RESTART <span>→</span>
                </button>
                <button className="record-button" onClick={() => setOverlay("repair")}>OPEN MAINTENANCE RECORD <span>↗</span></button>
              </div>
            </div>

            <div className="incident-timeline" aria-label="Incident lifecycle">
              {PHASES.map((phase, index) => (
                <button key={phase} className={`${index < phaseIndex ? "done" : ""} ${index === phaseIndex ? "current" : ""}`} onClick={() => index <= phaseIndex && flash(`${phase}: ${index < phaseIndex ? "documented in repair order" : "current gate"}`)}>
                  <i>{index < phaseIndex ? "✓" : index + 1}</i><span>{phase}</span>
                </button>
              ))}
            </div>
          </article>

          {GarageSceneComponent ? <GarageSceneComponent services={services} selectedName={selected.name} onSelect={setSelectedName} onOtisClick={() => setOtisOpen(true)} otisActivity={otisActivity} /> : <section className="machine-floor-3d scene-loading" aria-label="Loading interactive machine floor"><div><span>INITIALIZING MACHINE FLOOR</span><b>Bringing the 3D inspection environment online…</b></div></section>}

          <article className="evidence-panel panel">
            <div className="panel-heading compact">
              <div><p className="eyebrow">INSPECTION FILE · {selected.name.toUpperCase()}</p><h2>Evidence before action</h2></div>
              <span className="evidence-count">{hasAffectedDependency ? "DEPENDENCY AFFECTED" : "6 ATTACHMENTS"}</span>
            </div>
            <div className="evidence-tabs" role="tablist">
              {(["LOGS", "HEALTH", "CONFIG", "DEPENDENCIES", "RESTARTS"] as EvidenceTab[]).map((tab) => <button key={tab} className={tab === evidenceTab ? "active" : ""} onClick={() => setEvidenceTab(tab)}>{tab}</button>)}
            </div>
            <div className="evidence-body">
              {evidenceTab === "LOGS" && <div className="log-sheet"><div className="sheet-clip" /><p>BOUNDED LOG EXCERPT · EXACTLY 12 LINES · {selectedLogs.source.toUpperCase()} · {selectedLogs.observedAt}</p><pre>{selectedLogs.lines.map((line, index) => <code key={`${line}-${index}`} className={/ERROR|503|failed/i.test(line) ? "error" : ""}>{line}</code>)}</pre><button onClick={fetchLogs}>REFRESH BOUNDED LOGS</button></div>}
              {evidenceTab === "HEALTH" && <div className="evidence-grid"><EvidenceCard label="READINESS" value={selected.health.readiness} tone={serviceCondition(selected) === "healthy" ? "good" : serviceCondition(selected) === "unavailable" ? "warn" : "bad"} note={`${selected.health.source.toUpperCase()} · ${selected.health.observedAt}`}/><EvidenceCard label="LATENCY" value={selected.health.latency} tone="warn" note="Observed value or unavailable"/><EvidenceCard label="PROCESS" value={selected.health.process} tone={selected.health.process === "unavailable" ? "warn" : "good"} note={`Uptime ${selected.runtime?.uptime || "unavailable"}`}/><EvidenceCard label="PORT" value={selected.health.port} tone={selected.health.port === "unavailable" ? "warn" : "good"} note="Observed value or unavailable"/></div>}
              {evidenceTab === "CONFIG" && <div className="config-diff"><p>CONFIGURATION EVIDENCE</p><div><span>No configuration comparison is attached to this observation-only milestone.</span></div></div>}
              {evidenceTab === "DEPENDENCIES" && <DependencyGraph selected={selected} services={services} onSelect={(name) => setSelectedName(name)} />}
              {evidenceTab === "RESTARTS" && <div className="restart-history"><span><b>UNAVAILABLE</b>No observed restart history<em>Static history suppressed</em></span></div>}
            </div>
          </article>

          <article className="shop-journal panel">
            <div className="panel-heading compact"><div><p className="eyebrow">DURABLE SHIFT NARRATIVE</p><h2>Shop Journal</h2></div></div>
            <div className="journal-list"><div className="latest"><time>—</time><i /><span><b>Observation-only milestone</b><small>Static incident history is suppressed until a live journal source is normalized.</small></span></div></div>
          </article>
        </section>

        <aside className="foreman-column">
          <article className="otis-brief panel">
            <div className="otis-plate"><span className="otis-avatar"><i className="hair"/><b className="eye left"/><b className="eye right"/><em/></span><div><p className="eyebrow">FOREMAN · SHIFT BRIEF</p><h2>Otis</h2></div><span className="otis-state">{briefing.state}<br/><small>{services[0]?.observedAt || "UNAVAILABLE"}</small></span></div>
            <div className="brief-section fact"><span>OBSERVED EVIDENCE</span><p>{briefing.fact}</p></div>
            <div className="brief-section suggestion"><span>RECOMMENDATION</span><p>{briefing.recommendation}</p></div>
            <div className="otis-rule"><i>!</i><p>I will not call this repaired until the post-action health check and dependency verification both pass.</p></div>
            <button className="talk-to-otis" onClick={() => setOtisOpen(true)}><span>TALK TO OTIS</span><small>Short, evidence-aware conversation</small><b>→</b></button>
          </article>

          <OperatorPriorities priorities={operatorContext.priorities} />

          <OperatorTimeline entries={observationInspector.timeline} />

          {showObservationInspector && <ObservationInspector snapshot={observationInspector} />}

          <ActionQueue proposals={proposals} proposedCount={proposedCount} onReview={openReview} onRefresh={refreshProposals} />

          <article className="tool-bench panel">
            <div className="panel-heading compact"><div><p className="eyebrow">CONTROLLED ACCESS</p><h2>Tool Bench</h2></div></div>
            <div className="tool-switch"><button className={toolMode === "inspection" ? "active" : ""} onClick={() => setToolMode("inspection")}>INSPECTION</button><button className={toolMode === "repair" ? "active repair" : ""} onClick={() => setToolMode("repair")}>REPAIR</button></div>
            <div className="tool-grid">
              {toolMode === "inspection" ? ["Health Check", "View Logs", "Inspect Ports", "Compare Config", "Dependency Graph", "Runtime Details"].map((tool) => <button key={tool} onClick={() => {
                if (tool === "Health Check") runHealthCheck();
                else if (tool === "View Logs") fetchLogs();
                else if (tool === "Dependency Graph") setEvidenceTab("DEPENDENCIES");
                else if (tool === "Compare Config") setEvidenceTab("CONFIG");
                else flash(`${tool} inspection opened for ${selected.displayName}`);
              }}><i>⌁</i><span>{tool}</span></button>) : restartCapability.supported && connected ? <button onClick={openRestartProposal}><i>!</i><span>Propose restart</span></button> : <p className="action-disabled">{connected ? restartCapability.reason || "Restart proposals are unavailable for this service." : "Restart proposals require live trusted inventory."}</p>}
            </div>
            {toolMode === "repair" && <p className="guard-note">{restartCapability.supported ? "Restart creates an evidence-backed proposal for human review. Approval cannot execute it in this milestone." : restartCapability.reason || "Restart proposals are unavailable for this service."}</p>}
          </article>
        </aside>
      </div>

      <footer><span className="service-id">SERVICE PLATE · GA2-OTIS-OPS</span><span>{selected.source.toUpperCase()} EVIDENCE · OBSERVED {selected.observedAt}</span><span>AUTHORITY: HUMAN OPERATOR</span></footer>

      {overlay && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setOverlay(null)}>
        <aside className="drawer">
          <button className="close" onClick={() => setOverlay(null)} aria-label="Close drawer">×</button>
          {overlay === "settings" ? <Settings save={saveSettings} /> : overlay === "tools" ? null : <RepairRecord phaseIndex={phaseIndex} setPhaseIndex={setPhaseIndex} onApprove={openRestartProposal} />}
        </aside>
      </div>}

      {proposalOpen && <div className="modal-layer" role="dialog" aria-modal="true" aria-labelledby="proposal-title">
        <div className="approval-modal action-modal"><p className="eyebrow">OBSERVE · PROPOSE</p><h2 id="proposal-title">Propose restart for {selected.displayName}</h2><p>This creates a volatile review record only. Host, manager, process, executor, and operator identity are derived server-side.</p><label className="action-field">OPERATOR REASON<textarea value={proposalReason} maxLength={500} onChange={(event) => setProposalReason(event.target.value)} placeholder="Describe the observed condition and why a restart should be reviewed." /></label><section className="proposal-evidence"><b>EVIDENCE REFERENCES</b><ul>{selectedEvidenceRefs.map((reference) => <li key={reference}>{reference}</li>)}</ul></section><p className="volatile-warning">{VOLATILE_ACTION_WARNING}</p><div className="modal-actions"><button onClick={() => setProposalOpen(false)}>CANCEL</button><button className="approve" disabled={actionLoading || proposalReason.trim().length < 12} onClick={proposeRestart}>{actionLoading ? "CREATING…" : "CREATE PROPOSAL"}</button></div></div>
      </div>}

      {reviewingProposal && <div className="modal-layer" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <div className="approval-modal action-modal"><p className="eyebrow">HUMAN REVIEW · VERSION {reviewingProposal.version}</p><h2 id="review-title">Review {reviewingProposal.actionType}</h2><p><b>{reviewingProposal.serviceName}</b> · {reviewingProposal.id}</p>{reviewingProposal.state === "approved" && <p className="approved-unavailable">{APPROVED_EXECUTION_UNAVAILABLE}</p>}<dl><div><dt>STATE</dt><dd>{reviewingProposal.state}</dd></div><div><dt>EVIDENCE</dt><dd>{reviewingProposal.evidenceRefs.length} references</dd></div><div><dt>EXPIRES</dt><dd>{reviewingProposal.expiresAt}</dd></div></dl><section className="audit-review"><b>AUDIT TIMELINE</b>{reviewingProposal.events.map((event) => <p key={event.id}><span>{event.eventType}</span>{event.timestamp}<small>{event.actorDisplayName} · v{event.version}</small></p>)}</section>{reviewingProposal.state === "proposed" && <><div className="review-switch"><button className={reviewDecision === "approve" ? "active" : ""} onClick={() => { setReviewDecision("approve"); setReviewConfirmation(""); }}>APPROVE</button><button className={reviewDecision === "reject" ? "active reject" : ""} onClick={() => { setReviewDecision("reject"); setReviewConfirmation(""); }}>REJECT</button></div><label className="action-field">TYPE EXACTLY <code>{actionConfirmation(reviewDecision, reviewingProposal.id)}</code><input value={reviewConfirmation} onChange={(event) => setReviewConfirmation(event.target.value)} /></label><label className="action-field">{reviewDecision === "reject" ? "REJECTION NOTE · REQUIRED" : "REVIEW NOTE · OPTIONAL"}<textarea value={reviewNote} maxLength={500} onChange={(event) => setReviewNote(event.target.value)} /></label></>}<p className="volatile-warning">Approval records authority for a future workflow. Execution and verification remain unavailable.</p><div className="modal-actions"><button onClick={() => setReviewingProposal(null)}>CLOSE</button>{reviewingProposal.state === "proposed" && <button className={reviewDecision === "approve" ? "approve" : "reject"} disabled={actionLoading || reviewConfirmation !== actionConfirmation(reviewDecision, reviewingProposal.id) || (reviewDecision === "reject" && reviewNote.trim().length < 8)} onClick={submitReview}>{actionLoading ? "RECORDING…" : `RECORD ${reviewDecision.toUpperCase()}`}</button>}</div></div>
      </div>}
      {otisOpen && <OtisConversation service={{ displayName: selected.displayName, condition: serviceCondition(selected), activity: selected.activity, warnings: [] }} onActivityChange={setOtisActivity} onClose={() => { setOtisActivity("idle"); setOtisOpen(false); }} />}
      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}

function ActionQueue({
  proposals,
  proposedCount,
  onReview,
  onRefresh,
}: {
  proposals: ActionProposal[];
  proposedCount: number;
  onReview: (proposal: ActionProposal) => void;
  onRefresh: () => void;
}) {
  return <article className="approval-queue panel" aria-label="Action Queue">
    <div className="panel-heading compact"><div><p className="eyebrow">GUARDED ACTIONS</p><h2>Action Queue</h2></div><button className="queue-refresh" onClick={onRefresh}>↻</button><span className="count-badge">{proposedCount}</span></div>
    <p className="volatile-warning">{VOLATILE_ACTION_WARNING}</p>
    <p className="execution-boundary">{APPROVED_EXECUTION_UNAVAILABLE}</p>
    {proposals.length === 0
      ? <p className="queue-empty">No in-memory action proposals are available.</p>
      : <div className="action-list">{proposals.map((proposal) => <article className={`action-card ${proposal.state}`} key={proposal.id}>
        <header><div><small>{proposal.id}</small><b>{proposal.serviceName}</b><span>{proposal.actionType}</span></div><strong>{proposal.state.toUpperCase()}</strong></header>
        <p>{proposal.reason}</p>
        <dl><div><dt>EVIDENCE</dt><dd>{proposal.evidenceRefs.length}</dd></div><div><dt>CREATED</dt><dd>{proposal.createdAt}</dd></div><div><dt>EXPIRES</dt><dd>{proposal.expiresAt}</dd></div><div><dt>VERSION</dt><dd>{proposal.version}</dd></div></dl>
        {proposal.state === "approved" && <p className="approved-unavailable">{APPROVED_EXECUTION_UNAVAILABLE}</p>}
        <details><summary>AUDIT TIMELINE · {proposal.events.length}</summary><ol>{proposal.events.map((event) => <li key={event.id}><b>{event.eventType}</b><span>{event.timestamp}</span><small>{event.actorDisplayName} · {event.previousState || "created"} → {event.nextState} · v{event.version}</small></li>)}</ol></details>
        <button onClick={() => onReview(proposal)}>{proposal.state === "proposed" ? "REVIEW" : "INSPECT"} →</button>
      </article>)}</div>}
  </article>;
}

function EvidenceCard({ label, value, tone, note }: { label: string; value: string; tone: string; note: string }) {
  return <div className={`evidence-card ${tone}`}><span>{label}</span><b>{value}</b><small>{note}</small></div>;
}

function OperatorPriorities({ priorities }: { priorities: OperatorPriority[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return <article className="operator-priorities panel" aria-label="Operator priorities">
    <div className="panel-heading compact"><div><p className="eyebrow">OBSERVED PRIORITIES</p><h2>Operator priorities</h2></div><span className="priority-count">{priorities.length}</span></div>
    {priorities.length === 0 ? <p className="priority-empty">No priority was derived from the current observed evidence.</p> : <div className="priority-list">{priorities.map((priority) => <section key={priority.id} className={`priority ${priority.severity}`}>
      <div><span>{priority.severity.toUpperCase()}</span><b>{priority.title}</b><p>{priority.summary}</p></div>
      <button aria-expanded={expanded === priority.id} onClick={() => setExpanded((current) => current === priority.id ? null : priority.id)}>WHY</button>
      {expanded === priority.id && <div className="priority-why"><b>Evidence used</b>{priority.evidence.map((input) => <p key={`${input.metadata.label}-${input.observedAt}`}><span>{input.metadata.label}</span>{input.metadata.value}<small>{input.source.toUpperCase()} · {input.observedAt}</small></p>)}</div>}
    </section>)}</div>}
  </article>;
}

function OperatorTimeline({ entries }: { entries: ObservationInspectorSnapshot["timeline"] }) {
  const unavailableEntries = entries.filter((entry) => entry.source === "unavailable" || entry.severity === "unavailable");
  return <article className="operator-timeline panel" aria-label="Operator timeline">
    <div className="panel-heading compact"><div><p className="eyebrow">CURRENT OBSERVATION STORY</p><h2>Operator Timeline</h2></div><span className="priority-count">{entries.length}</span></div>
    {entries.length === 0 ? <p className="timeline-empty">No observations are available for this timeline.</p> : <>
      {unavailableEntries.length > 0 && <p className="timeline-unavailable">{unavailableEntries.length} observation{unavailableEntries.length === 1 ? " is" : "s are"} unavailable. No historical event has been inferred.</p>}
      <ol className="timeline-list">{entries.map((entry) => <li key={entry.id}><time>{entry.observedAt}</time><div><b>{entry.type}</b><span>{entry.subject} · {entry.source}{entry.severity ? ` · ${entry.severity}` : ""}</span><small>Observation: {entry.observationIds.join(", ")}</small></div></li>)}</ol>
    </>}
  </article>;
}

function ObservationInspector({ snapshot }: { snapshot: ObservationInspectorSnapshot }) {
  return <article className="observation-inspector panel" aria-label="Developer observation inspector">
    <div className="panel-heading compact"><div><p className="eyebrow">DEVELOPMENT ONLY</p><h2>Observation Inspector</h2></div><span className="priority-count">{snapshot.observations.length}</span></div>
    <p>Read-only view of the shared observation model and derived Why trace links.</p>
    <dl className="inspector-context"><div><dt>CONTEXT</dt><dd>{snapshot.contextSummary.source} · {snapshot.contextSummary.observedAt}</dd></div><div><dt>SELECTED</dt><dd>{snapshot.contextSummary.selectedService} · {snapshot.contextSummary.selectedServiceState}</dd></div><div><dt>STATES</dt><dd>inventory {snapshot.contextSummary.inventoryState} · logs {snapshot.contextSummary.logsState}</dd></div></dl>
    <InspectorGroups groups={snapshot.groups} />
    <details><summary>OPERATOR CONTEXT</summary><pre className="inspector-json">{JSON.stringify(snapshot.operatorContext, null, 2)}</pre></details>
    <details open><summary>SHARED OBSERVATIONS ({snapshot.observations.length})</summary><div className="inspector-list">{snapshot.observations.map((observed) => <div key={observationKey(observed)}><b>{observed.subject}</b><span>{observed.kind} · {observed.source} · {observed.observedAt}</span><small>{JSON.stringify(observed.metadata)}</small></div>)}</div></details>
    <details open><summary>OPERATOR TIMELINE ({snapshot.timeline.length})</summary><div className="inspector-list">{snapshot.timeline.map((entry) => <div key={entry.id}><b>{entry.type} · {entry.subject}</b><span>{entry.source} · {entry.observedAt}{entry.severity ? ` · ${entry.severity}` : ""}</span><small>Observation IDs: {entry.observationIds.join(", ")}</small></div>)}</div></details>
    <details open><summary>WHY TRACE ({snapshot.priorities.length})</summary><div className="inspector-list">{snapshot.priorities.map((priority) => <div key={priority.id}><b>{priority.severity} · {priority.id}</b><span>{priority.title}</span>{priority.evidence.map((evidence) => <small key={`${priority.id}-${evidence.label}`}>{evidence.label}: {evidence.value} → {evidence.observationKeys.join(", ") || "no shared observation match"}</small>)}</div>)}</div></details>
  </article>;
}

function InspectorGroups({ groups }: { groups: ObservationInspectorSnapshot["groups"] }) {
  const sections = [["SUBJECT", groups.bySubject], ["KIND", groups.byKind], ["SOURCE", groups.bySource], ["OBSERVED AT", groups.byObservedAt]] as const;
  return <div className="inspector-groups">{sections.map(([label, entries]) => <section key={label}><b>{label}</b><span>{entries.map((entry) => `${entry.value} (${entry.count})`).join(" · ")}</span></section>)}</div>;
}

function DependencyGraph({ selected, services, onSelect }: { selected: Service; services: Service[]; onSelect: (name: string) => void }) {
  const chain = selected.name === "garage-admin-v2" ? ["garage-admin-v2", "windows-garage-api", "taskmaster", "postgresql"] : [selected.name, ...(selected.dependencies || [])];
  return <div className="dependency-graph"><p>SERVICE RELATIONSHIP · CASCADE VIEW</p><div>{chain.map((name, index) => {
    const service = services.find((item) => item.name === name);
    const condition = service ? serviceCondition(service) : "healthy";
    return <span key={name}>{index > 0 && <i>→</i>}<button className={condition} onClick={() => service && onSelect(service.name)}><small>{index === 0 ? "SELECTED" : "DEPENDS ON"}</small><b>{service?.displayName || name}</b><em>{conditionLabel(condition)}</em></button></span>;
  })}</div><small className="cascade-note">PostgreSQL degradation marks upstream services as affected. It does not invent independent failures.</small></div>;
}

function Settings({ save }: { save: () => void }) {
  return <><p className="eyebrow">CONNECTION PLATE</p><h2>Garage API</h2><p className="drawer-lead">This workspace uses its same-origin, server-owned Garage API bridge.</p><div className="connection-note"><b>Operator boundary</b><p>API location and credentials are deployment configuration, never browser settings. Repair requests still travel through the existing approval-gated Service Actions system.</p></div><button className="wide-primary" onClick={save}>INSPECT CONNECTION</button></>;
}

function RepairRecord({ phaseIndex, setPhaseIndex, onApprove }: { phaseIndex: number; setPhaseIndex: (index: number) => void; onApprove: () => void }) {
  const sections = [
    ["Reason", "No live incident reason is attached to this observation-only view."],
    ["Evidence", "Review normalized live health and bounded logs before proposing an action."],
    ["Affected services", "Unavailable until live dependency evidence is observed."],
    ["Risk assessment", "Not assessed by this view."],
    ["Rollback plan", "Operator-supplied plan required before approval."],
    ["Approval history", "Use the volatile Action Queue for current proposal audit events."],
  ];
  return <><div className="record-title"><div><p className="eyebrow">MAINTENANCE RECORD</p><h2>UNAVAILABLE</h2></div><span>OBSERVE<br/><small>NO LIVE RECORD</small></span></div><p className="drawer-lead">No static incident record is presented as live evidence.</p><div className="record-sections">{sections.map(([title, text]) => <section key={title}><h3>{title}</h3><p>{text}</p></section>)}</div><section className="verification-list"><h3>Execution and verification</h3><p>Unavailable in this milestone. Approval cannot run a service-manager operation.</p></section><section className="completion-notes"><h3>Completion notes</h3><p>No execution or verification result can be produced by this release.</p></section><div className="record-actions"><button onClick={() => setPhaseIndex(Math.max(0, phaseIndex - 1))}>RETURN TO EVIDENCE</button><button className="approve" onClick={onApprove}>PROPOSE RESTART</button></div></>;
}
