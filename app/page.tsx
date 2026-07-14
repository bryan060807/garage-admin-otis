"use client";

import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import OtisConversation from "./OtisConversation";

type Condition = "healthy" | "watch" | "degraded" | "blocked";
type Service = {
  name: string;
  displayName: string;
  host: "windows" | "fedora";
  status?: string;
  pm2Status?: string;
  condition?: Condition;
  runtime?: { status?: string; restarts?: number; uptime?: string };
  health?: { status?: string };
  dependencies?: string[];
  activity?: string;
  inspected?: string;
  ticket?: string;
  warnings?: string[];
  port?: string;
};

type Phase = "Observed" | "Evidence Collected" | "Investigation" | "Repair Proposed" | "Awaiting Approval" | "Repair Executed" | "Verification" | "Closed";
type EvidenceTab = "LOGS" | "HEALTH" | "CONFIG" | "DEPENDENCIES" | "RESTARTS";
type Overlay = "repair" | "settings" | "tools" | null;

const PHASES: Phase[] = ["Observed", "Evidence Collected", "Investigation", "Repair Proposed", "Awaiting Approval", "Repair Executed", "Verification", "Closed"];

const DEMO: Service[] = [
  { name: "trackmaster", displayName: "TrackMaster", host: "windows", condition: "degraded", runtime: { status: "online", restarts: 3, uptime: "2h 14m" }, dependencies: ["windows-garage-api", "postgresql"], activity: "Health check failed 6m after deploy", inspected: "09:16 today", ticket: "RO-0247", warnings: ["Database connectivity failed twice", "Readiness probe 1.8s above threshold"], port: "4055" },
  { name: "postgresql", displayName: "PostgreSQL", host: "fedora", condition: "watch", runtime: { status: "online", restarts: 0, uptime: "18d 7h" }, dependencies: [], activity: "Connection pool saturation detected", inspected: "09:17 today", ticket: "RO-0247", warnings: ["Pool utilization reached 94%"], port: "5432" },
  { name: "garage-admin-v2", displayName: "Garage Admin V2", host: "windows", condition: "healthy", runtime: { status: "online", restarts: 0, uptime: "4d 11h" }, dependencies: ["windows-garage-api", "taskmaster"], activity: "Configuration verified", inspected: "08:42 today", port: "4040" },
  { name: "windows-garage-api", displayName: "Windows Garage API", host: "windows", condition: "healthy", runtime: { status: "online", restarts: 1, uptime: "4d 11h" }, dependencies: ["taskmaster"], activity: "Bounded logs retrieved", inspected: "08:44 today", port: "4050" },
  { name: "taskmaster", displayName: "TaskMaster", host: "windows", condition: "healthy", runtime: { status: "online", restarts: 0, uptime: "7d 2h" }, dependencies: ["postgresql"], activity: "Queue depth normal", inspected: "08:46 today", port: "4060" },
  { name: "cloudflare-ingress", displayName: "Cloudflare Ingress", host: "fedora", condition: "healthy", runtime: { status: "online", restarts: 0, uptime: "26d 5h" }, dependencies: ["garage-admin-v2"], activity: "Tunnel heartbeat received", inspected: "08:40 today", port: "443" },
];

const JOURNAL = [
  ["09:22", "Verification pending", "Restart has not been executed. Approval remains open."],
  ["09:20", "Repair order prepared", "RO-0247 proposes a TrackMaster restart after database review."],
  ["09:18", "Evidence collected", "Two failed health checks and a PostgreSQL pool warning attached."],
  ["09:14", "Condition observed", "TrackMaster readiness check failed six minutes after deployment."],
  ["08:46", "Shift inspection", "TaskMaster queue depth and worker runtime verified normal."],
];

function api(path: string) {
  const base = typeof window === "undefined" ? "" : (localStorage.getItem("garage-api-base") || "").replace(/\/$/, "");
  return `${base}${path}`;
}

function serviceCondition(service: Service): Condition {
  if (service.condition) return service.condition;
  const raw = String(service.health?.status || service.runtime?.status || service.pm2Status || service.status || "healthy").toLowerCase();
  if (/down|error|fail|offline|stopped/.test(raw)) return "blocked";
  if (/degraded|warning/.test(raw)) return "degraded";
  return "healthy";
}

function conditionLabel(condition: Condition) {
  return condition === "watch" ? "AFFECTED" : condition.toUpperCase();
}

export default function Home() {
  const [services, setServices] = useState<Service[]>(DEMO);
  const [selectedName, setSelectedName] = useState("trackmaster");
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [evidenceTab, setEvidenceTab] = useState<EvidenceTab>("LOGS");
  const [phaseIndex, setPhaseIndex] = useState(4);
  const [toast, setToast] = useState("");
  const [base, setBase] = useState("");
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [toolMode, setToolMode] = useState<"inspection" | "repair">("inspection");
  const [otisOpen, setOtisOpen] = useState(false);
  const [GarageSceneComponent, setGarageSceneComponent] = useState<ComponentType<{ services: Service[]; selectedName: string; onSelect: (name: string) => void; onOtisClick: () => void; otisSpeaking: boolean }> | null>(null);
  const [logs, setLogs] = useState<string[]>([
    "09:13:42  readiness probe exceeded 3000ms",
    "09:13:44  db pool: 47/50 connections active",
    "09:14:01  ERROR postgres connection acquisition timeout",
    "09:15:59  health /ready returned 503",
  ]);

  const selected = useMemo(() => services.find((service) => service.name === selectedName) || services[0], [services, selectedName]);
  const attention = useMemo(() => services.filter((service) => serviceCondition(service) !== "healthy"), [services]);
  const healthyCount = services.length - attention.length;
  const hasAffectedDependency = selected.dependencies?.some((name) => serviceCondition(services.find((service) => service.name === name) || selected) !== "healthy");

  const flash = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(api("/api/services"), { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("unavailable");
      const data = await response.json();
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length) throw new Error("empty");
      setServices(items.map((item: Service) => ({ ...item, name: item.name || "unnamed-service", displayName: item.displayName || item.name || "Unnamed service", host: item.host === "fedora" ? "fedora" : "windows" })));
      setConnected(true);
      flash("Live inventory inspected — evidence refreshed");
    } catch {
      setConnected(false);
      setServices(DEMO);
    } finally {
      setLoading(false);
    }
  }, [flash]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setBase(localStorage.getItem("garage-api-base") || "");
      refresh();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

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
      const response = await fetch(api(`/api/services/${encodeURIComponent(selected.name)}/logs`));
      if (!response.ok) throw new Error();
      const data = await response.json();
      setLogs(String(data.logs || data.error || JSON.stringify(data, null, 2)).split("\n").slice(-12));
      flash("Bounded log evidence attached");
    } catch {
      flash("Showing retained preview evidence — live logs unavailable");
    }
  }

  async function runHealthCheck() {
    flash(`Inspecting ${selected.displayName}…`);
    try {
      const response = await fetch(api(`/api/services/${encodeURIComponent(selected.name)}/health`));
      if (!response.ok) throw new Error();
      await refresh();
    } catch {
      window.setTimeout(() => flash("Inspection complete — preview evidence unchanged"), 500);
    }
  }

  async function proposeRestart() {
    setApprovalOpen(false);
    if (!connected) {
      flash("Proposal recorded in preview — execution blocked until live API connects");
      return;
    }
    try {
      const response = await fetch(api("/api/actions"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionType: "restart-service", serviceName: selected.name, host: selected.host, requestedBy: "garage-operator", reason: "RO-0247: restart proposed after evidence review" }),
      });
      if (!response.ok) throw new Error();
      flash("Restart proposal created — execution still requires approval");
    } catch {
      flash("Proposal could not reach the Service Actions system");
    }
  }

  function saveSettings() {
    localStorage.setItem("garage-api-base", base.trim().replace(/\/$/, ""));
    setOverlay(null);
    refresh();
  }

  function selectService(service: Service) {
    setSelectedName(service.name);
    setEvidenceTab(serviceCondition(service) === "healthy" ? "HEALTH" : "LOGS");
  }

  return (
    <main className="garage-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">GA</span>
          <div><strong>GARAGE ADMIN <i>V2</i></strong><small>OPERATOR WORKSPACE · BAY 02</small></div>
        </div>
        <div className="shift-state">
          <span className={`signal ${attention.length ? "amber" : "green"}`} />
          <div><b>{attention.length ? `${attention.length} ITEMS NEED ATTENTION` : "SHIFT NORMAL"}</b><small>{connected ? "LIVE SYSTEM EVIDENCE" : "SAFE PREVIEW DATA"}</small></div>
        </div>
        <div className="top-actions">
          <button onClick={refresh}>{loading ? "INSPECTING…" : "↻ INSPECT SHIFT"}</button>
          <button className="icon-button" onClick={() => setOverlay("settings")} aria-label="Connection settings">SET</button>
        </div>
      </header>

      <section className="shift-strip" aria-label="Current shift summary">
        <div><span>SHIFT</span><b>A · 08:00–16:00</b></div>
        <div><span>ACTIVE WORK</span><b className="amber-text">RO-0247</b></div>
        <div><span>AWAITING APPROVAL</span><b>01</b></div>
        <div><span>VERIFICATION</span><b>00</b></div>
        <div className="policy-stamp">OBSERVE <i>→</i> PROPOSE <i>→</i> APPROVE <i>→</i> APPLY <i>→</i> VERIFY</div>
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
                  <span className="service-main"><small>BAY {String(services.indexOf(service) + 1).padStart(2, "0")} · {service.host.toUpperCase()}</small><b>{service.displayName}</b><em>{service.activity || "No recent activity"}</em></span>
                  <span className="service-meta"><strong>{conditionLabel(condition)}</strong><small>{service.runtime?.uptime || "runtime —"}</small>{service.ticket && <mark>{service.ticket}</mark>}</span>
                </button>
              );
            })}
          </div>
          <button className="all-machines" onClick={() => flash(`${services.length} machines accounted for across Windows and Fedora`)}>VIEW FULL MACHINE INVENTORY <span>→</span></button>
        </aside>

        <section className="operations-column">
          <article className="active-order panel">
            <div className="work-order-head">
              <div className="work-tag"><span>ACTIVE REPAIR ORDER</span><b>RO-0247</b></div>
              <div><p className="eyebrow">TRACKMASTER / WINDOWS</p><h2>Readiness failure after deployment</h2><p>Database connectivity failed during the last two health checks. Restart is proposed, not authorized.</p></div>
              <button className="record-button" onClick={() => setOverlay("repair")}>OPEN MAINTENANCE RECORD <span>↗</span></button>
            </div>

            <div className="incident-timeline" aria-label="Incident lifecycle">
              {PHASES.map((phase, index) => (
                <button key={phase} className={`${index < phaseIndex ? "done" : ""} ${index === phaseIndex ? "current" : ""}`} onClick={() => index <= phaseIndex && flash(`${phase}: ${index < phaseIndex ? "documented in repair order" : "current gate"}`)}>
                  <i>{index < phaseIndex ? "✓" : index + 1}</i><span>{phase}</span>
                </button>
              ))}
            </div>
          </article>

          {GarageSceneComponent ? <GarageSceneComponent services={services} selectedName={selected.name} onSelect={setSelectedName} onOtisClick={() => setOtisOpen(true)} otisSpeaking={otisOpen} /> : <section className="machine-floor-3d scene-loading" aria-label="Loading interactive machine floor"><div><span>INITIALIZING MACHINE FLOOR</span><b>Bringing the 3D inspection environment online…</b></div></section>}

          <article className="evidence-panel panel">
            <div className="panel-heading compact">
              <div><p className="eyebrow">INSPECTION FILE · {selected.name.toUpperCase()}</p><h2>Evidence before action</h2></div>
              <span className="evidence-count">{hasAffectedDependency ? "DEPENDENCY AFFECTED" : "6 ATTACHMENTS"}</span>
            </div>
            <div className="evidence-tabs" role="tablist">
              {(["LOGS", "HEALTH", "CONFIG", "DEPENDENCIES", "RESTARTS"] as EvidenceTab[]).map((tab) => <button key={tab} className={tab === evidenceTab ? "active" : ""} onClick={() => setEvidenceTab(tab)}>{tab}</button>)}
            </div>
            <div className="evidence-body">
              {evidenceTab === "LOGS" && <div className="log-sheet"><div className="sheet-clip" /><p>BOUNDED LOG EXCERPT · LAST 12 LINES</p><pre>{logs.map((line, index) => <code key={`${line}-${index}`} className={/ERROR|503|failed/i.test(line) ? "error" : ""}>{line}</code>)}</pre><button onClick={fetchLogs}>REFRESH BOUNDED LOGS</button></div>}
              {evidenceTab === "HEALTH" && <div className="evidence-grid"><EvidenceCard label="READINESS" value={serviceCondition(selected) === "healthy" ? "PASS" : "FAIL · 503"} tone={serviceCondition(selected) === "healthy" ? "good" : "bad"} note="Last probe 09:16:01"/><EvidenceCard label="LATENCY" value="4.82 SEC" tone="warn" note="Threshold 3.00 sec"/><EvidenceCard label="PROCESS" value="ONLINE" tone="good" note={`Uptime ${selected.runtime?.uptime || "unknown"}`}/><EvidenceCard label="PORT" value={selected.port || "—"} tone="good" note="Listener confirmed"/></div>}
              {evidenceTab === "CONFIG" && <div className="config-diff"><p>DEPLOYMENT DIFFERENCE · 09:08</p><div><del>- DB_POOL_MAX=30</del><ins>+ DB_POOL_MAX=50</ins><span>Runtime configuration changed in latest deployment. No drift detected after deploy.</span></div></div>}
              {evidenceTab === "DEPENDENCIES" && <DependencyGraph selected={selected} services={services} onSelect={(name) => setSelectedName(name)} />}
              {evidenceTab === "RESTARTS" && <div className="restart-history"><span><b>09:08 today</b>Deployment restart<em>Expected · completed</em></span><span><b>Jul 12 · 18:42</b>Operator restart<em>RO-0239 · verified</em></span><span><b>Jul 08 · 07:11</b>Crash recovery<em>Automatic · investigated</em></span></div>}
            </div>
          </article>

          <article className="shop-journal panel">
            <div className="panel-heading compact"><div><p className="eyebrow">DURABLE SHIFT NARRATIVE</p><h2>Shop Journal</h2></div><button onClick={() => flash("Journal filtered to RO-0247")}>FILTER: ACTIVE ORDER</button></div>
            <div className="journal-list">
              {JOURNAL.map(([time, title, note], index) => <div key={time} className={index === 0 ? "latest" : ""}><time>{time}</time><i /><span><b>{title}</b><small>{note}</small></span></div>)}
            </div>
          </article>
        </section>

        <aside className="foreman-column">
          <article className="otis-brief panel">
            <div className="otis-plate"><span className="otis-avatar"><i className="hair"/><b className="eye left"/><b className="eye right"/><em/></span><div><p className="eyebrow">FOREMAN · SHIFT BRIEF</p><h2>Otis</h2></div><span className="otis-state">CONCERNED<br/><small>PROFESSIONALLY</small></span></div>
            <div className="brief-section fact"><span>CONFIRMED FACTS</span><p>TrackMaster became unhealthy six minutes after the latest deployment. Database connectivity failed during two health checks.</p></div>
            <div className="brief-section suggestion"><span>RECOMMENDATION</span><p>Review PostgreSQL pool pressure before authorizing a TrackMaster restart. A restart alone may hide the cause.</p></div>
            <div className="otis-rule"><i>!</i><p>I will not call this repaired until the post-action health check and dependency verification both pass.</p></div>
            <button className="talk-to-otis" onClick={() => setOtisOpen(true)}><span>TALK TO OTIS</span><small>Short, evidence-aware conversation</small><b>→</b></button>
          </article>

          <article className="approval-queue panel">
            <div className="panel-heading compact"><div><p className="eyebrow">GUARDED ACTIONS</p><h2>Approval Queue</h2></div><span className="count-badge">1</span></div>
            <button className="approval-card" onClick={() => setApprovalOpen(true)}><span><small>RO-0247 · HIGH ATTENTION</small><b>Restart TrackMaster</b><em>Rollback: restore prior process state</em></span><strong>REVIEW →</strong></button>
          </article>

          <article className="tool-bench panel">
            <div className="panel-heading compact"><div><p className="eyebrow">CONTROLLED ACCESS</p><h2>Tool Bench</h2></div></div>
            <div className="tool-switch"><button className={toolMode === "inspection" ? "active" : ""} onClick={() => setToolMode("inspection")}>INSPECTION</button><button className={toolMode === "repair" ? "active repair" : ""} onClick={() => setToolMode("repair")}>REPAIR</button></div>
            <div className="tool-grid">
              {(toolMode === "inspection" ? ["Health Check", "View Logs", "Inspect Ports", "Compare Config", "Dependency Graph", "Runtime Details"] : ["Restart Service", "Reload Config", "Apply Patch", "Rebuild Container"]).map((tool) => <button key={tool} onClick={() => {
                if (toolMode === "repair") { setApprovalOpen(true); return; }
                if (tool === "Health Check") runHealthCheck();
                else if (tool === "View Logs") fetchLogs();
                else if (tool === "Dependency Graph") setEvidenceTab("DEPENDENCIES");
                else if (tool === "Compare Config") setEvidenceTab("CONFIG");
                else flash(`${tool} inspection opened for ${selected.displayName}`);
              }}><i>{toolMode === "inspection" ? "⌁" : "!"}</i><span>{tool}</span></button>)}
            </div>
            {toolMode === "repair" && <p className="guard-note">Repair tools create proposals. Nothing executes without explicit approval.</p>}
          </article>
        </aside>
      </div>

      <footer><span className="service-id">SERVICE PLATE · GA2-OTIS-OPS</span><span>{connected ? "LIVE EVIDENCE" : "PREVIEW EVIDENCE"} · LAST INSPECTION 09:22</span><span>AUTHORITY: HUMAN OPERATOR</span></footer>

      {overlay && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setOverlay(null)}>
        <aside className="drawer">
          <button className="close" onClick={() => setOverlay(null)} aria-label="Close drawer">×</button>
          {overlay === "settings" ? <Settings base={base} setBase={setBase} save={saveSettings} /> : overlay === "tools" ? null : <RepairRecord phaseIndex={phaseIndex} setPhaseIndex={setPhaseIndex} onApprove={() => setApprovalOpen(true)} />}
        </aside>
      </div>}

      {approvalOpen && <div className="modal-layer" role="dialog" aria-modal="true" aria-labelledby="approval-title">
        <div className="approval-modal"><p className="eyebrow">EXPLICIT AUTHORIZATION REQUIRED</p><h2 id="approval-title">Authorize restart proposal?</h2><p>This approves a guarded restart request for <b>{selected.displayName}</b>. It does not authorize unrelated repairs.</p><dl><div><dt>EVIDENCE</dt><dd>6 attachments reviewed</dd></div><div><dt>RISK</dt><dd>Brief service interruption</dd></div><div><dt>ROLLBACK</dt><dd>Restore prior process state</dd></div></dl><label className="verify-check"><input type="checkbox" defaultChecked/> Run post-action health and dependency verification</label><div className="modal-actions"><button onClick={() => setApprovalOpen(false)}>CANCEL</button><button className="approve" onClick={proposeRestart}>AUTHORIZE PROPOSAL</button></div></div>
      </div>}
      {otisOpen && <OtisConversation service={{ displayName: selected.displayName, condition: serviceCondition(selected), activity: selected.activity, warnings: selected.warnings }} onClose={() => setOtisOpen(false)} />}
      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}

function EvidenceCard({ label, value, tone, note }: { label: string; value: string; tone: string; note: string }) {
  return <div className={`evidence-card ${tone}`}><span>{label}</span><b>{value}</b><small>{note}</small></div>;
}

function DependencyGraph({ selected, services, onSelect }: { selected: Service; services: Service[]; onSelect: (name: string) => void }) {
  const chain = selected.name === "garage-admin-v2" ? ["garage-admin-v2", "windows-garage-api", "taskmaster", "postgresql"] : [selected.name, ...(selected.dependencies || [])];
  return <div className="dependency-graph"><p>SERVICE RELATIONSHIP · CASCADE VIEW</p><div>{chain.map((name, index) => {
    const service = services.find((item) => item.name === name);
    const condition = service ? serviceCondition(service) : "healthy";
    return <span key={name}>{index > 0 && <i>→</i>}<button className={condition} onClick={() => service && onSelect(service.name)}><small>{index === 0 ? "SELECTED" : "DEPENDS ON"}</small><b>{service?.displayName || name}</b><em>{conditionLabel(condition)}</em></button></span>;
  })}</div><small className="cascade-note">PostgreSQL degradation marks upstream services as affected. It does not invent independent failures.</small></div>;
}

function Settings({ base, setBase, save }: { base: string; setBase: (value: string) => void; save: () => void }) {
  return <><p className="eyebrow">CONNECTION PLATE</p><h2>Garage API</h2><p className="drawer-lead">Connect this workspace to the existing guarded Garage Admin routes.</p><label className="field">API base URL<input value={base} onChange={(event) => setBase(event.target.value)} placeholder="blank = same origin"/></label><div className="connection-note"><b>Operator boundary</b><p>Credentials remain server-side. Repair requests still travel through the existing approval-gated Service Actions system.</p></div><button className="wide-primary" onClick={save}>SAVE & INSPECT CONNECTION</button></>;
}

function RepairRecord({ phaseIndex, setPhaseIndex, onApprove }: { phaseIndex: number; setPhaseIndex: (index: number) => void; onApprove: () => void }) {
  const sections = [
    ["Reason", "TrackMaster readiness failed six minutes after the 09:08 deployment."],
    ["Evidence", "Two 503 health checks, database acquisition timeout, PostgreSQL pool at 94%, configuration diff attached."],
    ["Affected services", "TrackMaster directly affected. TaskMaster and Garage Admin remain healthy; PostgreSQL is under watch."],
    ["Risk assessment", "Moderate. Restart causes a brief interruption and may conceal unresolved database pressure."],
    ["Rollback plan", "Stop the new process, restore prior PM2 process state, confirm listener on port 4055, rerun health checks."],
    ["Approval history", "09:18 proposed by Otis · awaiting Bryan / human operator."],
  ];
  return <><div className="record-title"><div><p className="eyebrow">MAINTENANCE RECORD</p><h2>RO-0247</h2></div><span>OPEN<br/><small>REV 03</small></span></div><p className="drawer-lead">TrackMaster readiness failure after deployment</p><div className="record-sections">{sections.map(([title, text]) => <section key={title}><h3>{title}</h3><p>{text}</p></section>)}</div><section className="verification-list"><h3>Verification checklist</h3>{["Process returns online", "Readiness passes twice", "PostgreSQL pool below 80%", "Dependent services remain healthy", "Journal completion evidence"].map((item, index) => <label key={item}><input type="checkbox" checked={index === 0 && phaseIndex > 5} readOnly/><span>{item}</span></label>)}</section><section className="completion-notes"><h3>Completion notes</h3><p>Pending execution and independent verification. Success has not been claimed.</p></section><div className="record-actions"><button onClick={() => setPhaseIndex(Math.max(2, phaseIndex - 1))}>RETURN TO INVESTIGATION</button><button className="approve" onClick={onApprove}>REVIEW APPROVAL</button></div></>;
}
