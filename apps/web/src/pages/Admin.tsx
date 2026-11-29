import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Activity, AlertTriangle, ExternalLink, FileText, LayoutDashboard, Layers, ListChecks, Printer, RotateCcw, ShieldCheck, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api, ApiError, errorMessage, PANE, paneUrl, TOWN, type Issue } from "../lib/api";
import { fmtDateTime, ISSUE_CATEGORIES, newKey, relTime, STATUS_LABEL, STATUS_ORDER } from "../lib/format";
import { roleOf, useSession } from "../lib/session";
import { useLive, usePollInterval } from "../lib/live";
import { demoSignal } from "../lib/demo";
import TownMap, { type HeatCell, type IssuePoint } from "../components/TownMap";
import DemoLogin from "../components/DemoLogin";
import { Button, Spinner, STATUS_HEX, StatusBadge } from "../components/ui";
import { useLiveMarks } from "../lib/motion";
import { BarList, KpiCard } from "../components/Kpi";
import { fmtHours, openCount, useAttention, useMetrics, type Metrics } from "../lib/insights";

interface AuditOut {
  issue: { id: string; public_ref: string; status: string; version: number };
  audit: { id: string; ts: string; actor: string | null; action: string; result: string; request_id: string | null; meta: unknown }[];
  transitions: { seq: number; kind: string; old_state: string | null; new_state: string; reason: string | null; ts: string }[];
}
interface ContentItem { id: string; kind: string; title: string; status: string; version: number; body: string; updated_at: string; event_kind?: string; severity?: string; start_at?: string }

const catLabel = (c: string) => ISSUE_CATEGORIES.find((x) => x.value === c)?.label ?? c;
const ACTION_LABEL: Record<string, string> = {
  acknowledged: "Acknowledge", assigned: "Assign…", in_progress: "Start work", resolved: "Mark resolved", closed: "Close",
};
const needsReason = (from: string, to: string) =>
  (to === "closed" && (from === "submitted" || from === "acknowledged")) || (to === "acknowledged" && (from === "resolved" || from === "closed"));

export default function Admin() {
  const s = useSession();
  const role = roleOf(s.data);
  if (s.isLoading) return <div className="min-h-[70vh] bg-cream px-4 py-10 text-slate"><Spinner /></div>;
  if (role !== "staff" && role !== "admin") {
    return (
      <div className="min-h-[70vh] bg-cream px-4 py-12 text-slate">
        <div className="mx-auto max-w-4xl rounded-[2rem] border border-line bg-paper p-6 ">
          <h1 className="mb-1 text-3xl font-semibold text-forest">Staff console</h1>
          <p className="mb-5 text-ink-muted">Only sample staff and admin roles can open this console. The server enforces this - residents get 403.</p>
          <DemoLogin only={["staff", "admin"]} title="Sign in with a sample staff role" />
        </div>
      </div>
    );
  }
  return <Console isAdmin={role === "admin"} />;
}

function Console({ isAdmin }: { isAdmin: boolean }) {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") ?? "dashboard";
  const selected = sp.get("issue");
  const select = (id: string | null) => { const n = new URLSearchParams(sp); if (id) n.set("issue", id); else n.delete("issue"); setSp(n, { replace: true }); };
  const [statusFilter, setStatusFilter] = useState<string>("open");
  const poll = usePollInterval();
  const issues = useQuery({
    queryKey: ["admin", "issues"],
    queryFn: ({ signal }) => api<{ items: Issue[] }>(`/api/v1/admin/issues?town_id=${TOWN}`, { signal }),
    refetchInterval: poll,
  });
  const metrics = useMetrics();
  const heat = useQuery({ queryKey: ["admin", "heat"], queryFn: ({ signal }) => api<{ cells: HeatCell[] }>(`/api/v1/admin/heatmap?town_id=${TOWN}&zoom=15`, { signal }) });
  const [showHeat, setShowHeat] = useState(false);

  const list = useMemo(() => (issues.data?.items ?? []).filter((i) =>
    statusFilter === "all" ? true : statusFilter === "open" ? !["resolved", "closed"].includes(i.status) : i.status === statusFilter), [issues.data, statusFilter]);
  const points: IssuePoint[] = useMemo(() => list.map((i) => ({ id: i.id, lat: i.location.lat, lon: i.location.lon, status: i.status, label: `${i.public_ref} ${catLabel(i.category)}` })), [list]);
  // Rows that arrive over SSE slide in with an amber ring pulse and a "NEW" tag that fades after 4 s; status changes flash once.
  const marks = useLiveMarks(issues.data?.items, 4200);

  return (
    <div className="min-h-screen bg-cream text-slate">
      <div className="mx-auto max-w-[1680px] px-4 py-6 lg:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <ShieldCheck className="h-7 w-7 text-forest" aria-hidden />
          <h1 className="text-2xl font-bold text-slate sm:text-3xl">Operations console</h1>
          <span className="micro rounded-full border border-line bg-paper px-3 py-1 text-forest">St. Jacobs demo workspace · sample data</span>
          <div role="tablist" aria-label="Console sections" className="ml-auto inline-flex rounded-full border border-line bg-paper p-1">
            {[["dashboard", "Dashboard", LayoutDashboard], ["queue", "Queue & map", ListChecks], ["content", "Content", FileText], ["audit", "Audit log", Activity]].map(([id, label, Icon]) => {
              const I = Icon as typeof ListChecks;
              return (
                <button key={id as string} role="tab" aria-selected={tab === id} onClick={() => setSp({ tab: id as string })}
                  className={clsx("inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-colors duration-150", tab === id ? "bg-forest text-white" : "text-slate hover:bg-sand")}>
                  <I className="h-4 w-4" aria-hidden /> {label as string}
                </button>
              );
            })}
          </div>
          <Link to="/admin/report" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-sand px-3.5 py-1.5 text-sm font-semibold text-slate hover:bg-line" data-testid="council-report-link">
            <Printer className="h-4 w-4" aria-hidden /> Council report
          </Link>
          <ResetDemo />
        </div>

        {(tab === "dashboard" || (tab === "queue" && !PANE)) && <Kpis m={metrics.data} loading={metrics.isLoading} />}
        {tab === "dashboard" && <Dashboard m={metrics.data} issues={issues.data?.items ?? []} onOpen={(id) => setSp({ tab: "queue", issue: id })} />}

        {tab === "queue" && (
          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[400px_minmax(0,1fr)_360px]">
            <section aria-labelledby="q-h" className="order-1 rounded-2xl border border-line bg-paper">
              <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
                <h2 id="q-h" className="font-semibold">Ticket queue</h2>
                <label htmlFor="sf" className="sr-only">Filter by status</label>
                <select id="sf" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="ml-auto rounded-lg border border-line bg-sand px-2 py-1.5 text-sm">
                  <option value="open">Open</option>
                  <option value="all">All</option>
                  {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              </div>
              {issues.isLoading && <div className="p-3"><Spinner /></div>}
              {issues.isError && <p className="p-3 text-alert">{errorMessage(issues.error)}</p>}
              <ul className="max-h-[340px] divide-y divide-line overflow-auto xl:max-h-[560px]" data-testid="admin-queue">
                {list.map((i) => (
                  <li key={i.id} className={marks[i.id] === "new" ? "row-live" : marks[i.id] === "changed" ? "row-changed" : undefined}
                    style={{ ["--flash" as string]: STATUS_HEX[i.status] }} data-live={marks[i.id]}>
                    <button type="button" onClick={() => select(i.id)} aria-current={selected === i.id}
                      className={clsx("relative w-full border-l-[3px] px-3 py-3 text-left transition-colors duration-150 hover:bg-sand", selected === i.id ? "bg-forest-50 ring-1 ring-inset ring-forest" : "")}
                      style={{ borderLeftColor: STATUS_HEX[i.status] }}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-mono font-bold text-forest">{i.public_ref}{marks[i.id] === "new" && <span className="new-tag" data-testid="new-tag">New</span>}</span>
                        <StatusBadge status={i.status} className="!text-xs" />
                      </span>
                      <span className="mt-0.5 block font-semibold">{catLabel(i.category)}{i.priority ? ` · ${i.priority}` : ""}</span>
                      <span className="block truncate text-sm text-ink-muted">{i.description}</span>
                      <span className="block text-xs text-ink-muted">{i.reporter?.display_name} · {relTime(i.created_at)}</span>
                    </button>
                  </li>
                ))}
                {issues.data && list.length === 0 && <li className="p-4 text-ink-muted">No tickets in this view.</li>}
              </ul>
            </section>
            <section aria-label="Ticket map" className="relative order-3 min-h-[420px] overflow-hidden rounded-2xl border border-line xl:order-2">
              <TownMap variant="admin" issues={points} heatCells={showHeat ? heat.data?.cells : []} selectedId={selected} onSelect={select}
                className="h-full min-h-[420px] w-full" ariaLabel="Map of ticket locations. The same tickets are listed in the queue." />
              <div className="absolute left-3 top-3 flex gap-2">
                <button type="button" aria-pressed={showHeat} onClick={() => setShowHeat((v) => !v)}
                  className={clsx("inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold", showHeat ? "bg-forest text-white" : "border border-line bg-paper/95 text-slate shadow-[var(--shadow-soft)]")}>
                  <Layers className="h-4 w-4" aria-hidden /> Density
                </button>
              </div>
            </section>
            {/* Below xl the ticket panel comes straight after the queue, so the next action is in view. */}
            <aside className="order-2 space-y-4 xl:order-3">
              {selected ? <IssuePanel id={selected} onClose={() => select(null)} /> : <LiveFeed />}
              {selected && <LiveFeed />}
            </aside>
          </div>
        )}
        {tab === "content" && <Content isAdmin={isAdmin} />}
        {tab === "audit" && <AuditLog />}
      </div>
    </div>
  );
}

function Kpis({ m, loading }: { m?: Metrics; loading: boolean }) {
  const sc = m?.status_counts;
  const dur = (d: Metrics["durations"]["acknowledge"] | undefined) =>
    d?.median_hours != null ? fmtHours(d.median_hours) : "-";
  const durSub = (d: Metrics["durations"]["acknowledge"] | undefined) =>
    !d ? "" : d.median_hours != null ? `median of ${d.sample_size} tickets` : `needs ${d.min_sample}, have ${d.sample_size}`;
  return (
    <div className="mt-5">
      <ul className="stagger grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" aria-label="Key figures">
        <KpiCard dark loading={loading} label="Open tickets" value={openCount(m) ?? "-"} testId="kpi-open" tone={STATUS_HEX.submitted}
          sub={sc ? `${sc.submitted} not yet acknowledged` : undefined}
          how="Count of tickets in Submitted, Acknowledged, Assigned or In progress." />
        <KpiCard dark loading={loading} label="Acknowledged" value={sc?.acknowledged ?? "-"} testId="kpi-acknowledged" tone={STATUS_HEX.acknowledged}
          sub="awaiting assignment"
          how="Tickets whose current status is Acknowledged." />
        <KpiCard dark loading={loading} label="In progress" value={sc ? sc.assigned + sc.in_progress : "-"} testId="kpi-in-progress" tone={STATUS_HEX.in_progress}
          sub={sc ? `${sc.assigned} assigned · ${sc.in_progress} started` : undefined}
          how="Tickets currently Assigned or In progress." />
        <KpiCard dark loading={loading} label="Resolved" value={sc?.resolved ?? "-"} testId="kpi-resolved" tone={STATUS_HEX.resolved}
          sub={sc ? `${sc.closed} closed` : undefined} how="Tickets whose current status is Resolved; Closed counted separately." />
        <KpiCard dark loading={loading} label="Median to ack" value={dur(m?.durations.acknowledge)} testId="kpi-median-ack" tone={STATUS_HEX.assigned}
          sub={durSub(m?.durations.acknowledge)}
          how="From each ticket's Submitted timestamp to its first Acknowledged timestamp in the transition log. Shown from 3 tickets." />
        <KpiCard dark loading={loading} label="Median to resolve" value={dur(m?.durations.resolve)} testId="kpi-median-resolve" tone={STATUS_HEX.closed}
          sub={durSub(m?.durations.resolve)}
          how="From Submitted to the first Resolved timestamp in the transition log. Shown from 3 tickets." />
      </ul>
      <p className="mt-2 text-xs text-ink-muted">{m?.note ?? "Figures are computed from the demo database."}{m ? ` Live connections now: ${m.live_streams}.` : ""}</p>
    </div>
  );
}

function Dashboard({ m, issues, onOpen }: { m?: Metrics; issues: Issue[]; onOpen: (id: string) => void }) {
  const att = useAttention();
  const open = useMemo(() => issues.filter((i) => !["resolved", "closed"].includes(i.status)), [issues]);
  const points: IssuePoint[] = useMemo(() => open.map((i) => ({ id: i.id, lat: i.location.lat, lon: i.location.lon, status: i.status, label: `${i.public_ref} ${catLabel(i.category)}` })), [open]);
  const catRows = Object.entries(m?.by_category ?? {}).sort((a, b) => b[1].total - a[1].total)
    .map(([k, v]) => ({ key: k, label: catLabel(k), value: v.total, accent: v.open }));
  const statusRows = STATUS_ORDER.map((s) => ({ key: s, label: STATUS_LABEL[s], value: m?.status_counts[s] ?? 0, color: STATUS_HEX[s] }));
  const attMarks = useLiveMarks(att.data?.items);
  return (
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,5fr)]">
      <section aria-labelledby="na-h" className="rounded-2xl border border-line bg-paper p-4" data-testid="needs-attention">
        <h2 id="na-h" className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-gold" aria-hidden /> Needs attention</h2>
        <p className="mt-0.5 text-xs text-ink-muted">Fixed rules, no AI: {att.data?.rules.map((r) => r.text).join(" · ") ?? "loading rules"}.</p>
        {att.isLoading && <Spinner />}
        {att.isError && <p className="mt-2 text-sm text-alert">{errorMessage(att.error)}</p>}
        {att.data && att.data.items.length === 0 && <p className="mt-3 text-sm text-ink-muted">Nothing matches a rule right now.</p>}
        <ul className="mt-3 divide-y divide-line">
          {att.data?.items.map((a) => (
            <li key={a.id} className={attMarks[a.id] === "new" ? "row-live rounded-lg" : attMarks[a.id] === "changed" ? "row-changed rounded-lg" : undefined}
              style={{ ["--flash" as string]: STATUS_HEX[a.status] }}>
              <button type="button" onClick={() => onOpen(a.id)} className="w-full rounded-lg px-1 py-2.5 text-left transition-colors duration-150 hover:bg-sand">
                <span className="flex items-center gap-2">
                  <span className={clsx("h-2.5 w-2.5 shrink-0 rounded-full", a.severity >= 3 ? "bg-alert" : a.severity === 2 ? "bg-gold" : "bg-line")} aria-hidden />
                  <span className="whitespace-nowrap font-mono font-bold text-forest">{a.public_ref}</span>
                  <span className="truncate font-semibold">{catLabel(a.category)}</span>
                  <StatusBadge status={a.status} className="ml-auto !text-xs" />
                </span>
                <span className="mt-0.5 block pl-4.5 text-sm text-ink-muted">{a.reasons.map((r) => r.label).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="ch-h" className="space-y-5 rounded-2xl border border-line bg-paper p-4">
        <div>
          <h2 id="ch-h" className="font-semibold">Tickets by status</h2>
          <p className="mb-2 text-xs text-ink-muted">All tickets in the demo workspace, current status.</p>
          <BarList dark rows={statusRows} label="Tickets by status" />
        </div>
        <div>
          <h3 className="font-semibold">Tickets by category</h3>
          <p className="mb-2 text-xs text-ink-muted">Solid bar and first number: open. Full bar and second number: all tickets.</p>
          <BarList dark rows={catRows} label="Tickets by category, open of total" />
        </div>
      </section>
      <section aria-label="Map of open tickets" className="relative min-h-[380px] overflow-hidden rounded-2xl border border-line">
        <TownMap variant="admin" issues={points} onSelect={onOpen} className="h-full min-h-[380px] w-full"
          ariaLabel="Map of open tickets. The same tickets are in the needs-attention list and the queue." />
        <p className="micro absolute left-3 top-3 rounded-full border border-line bg-paper/90 px-3 py-1 text-slate">Open tickets · {open.length}</p>
      </section>
    </div>
  );
}

function LiveFeed() {
  const feed = useLive((s) => s.feed);
  const recent = useQuery({
    queryKey: ["admin", "audit-recent"],
    queryFn: ({ signal }) => api<{ items: { id: string; ts: string; actor: string | null; action: string }[] }>(`/api/v1/admin/audit?town_id=${TOWN}&limit=6`, { signal }),
    enabled: feed.length === 0,
  });
  const mode = useLive((s) => s.mode);
  return (
    <section aria-labelledby="feed-h" className="rounded-2xl border border-line bg-paper p-4">
      <h2 id="feed-h" className="flex items-center gap-2 font-semibold">
        <span className={clsx("h-2.5 w-2.5 rounded-full", mode === "sse" ? "live-dot bg-gold" : mode === "polling" ? "bg-gold/50" : "bg-line")} aria-hidden />
        Live activity <span className="text-xs font-normal text-ink-muted">({mode === "sse" ? "server-sent events" : mode === "polling" ? "polling every 3 s" : "connecting"})</span>
      </h2>
      <ol className="mt-3 max-h-64 space-y-2 overflow-auto text-sm" aria-live="polite" data-testid="live-feed">
        {feed.length === 0 && (
          <>
            <li className="text-ink-muted">No live events since this page opened. New reports appear here instantly. Recent audit entries:</li>
            {recent.data?.items.slice(0, 6).map((a) => (
              <li key={a.id} className="rounded-lg bg-sand/60 px-3 py-2 text-ink-muted">
                <span className="text-forest">{a.action}</span> · {a.actor ?? "system"}
                <span className="float-right text-xs text-ink-muted">{relTime(a.ts)}</span>
              </li>
            ))}
          </>
        )}
        {feed.map((e, idx) => (
          <li key={`${e.at}-${e.type}-${e.kind ?? ""}-${e.issue_id ?? idx}`} className="row-live rounded-lg border-l-[3px] bg-sand px-3 py-2"
            style={{ borderLeftColor: STATUS_HEX[e.status ?? ""] ?? "var(--color-forest)", ["--flash" as string]: STATUS_HEX[e.status ?? ""] ?? "var(--color-forest)" }}>
            <span className="font-mono text-forest">{e.public_ref ?? e.issue_id?.slice(0, 8)}</span>{" "}
            {e.kind === "issue_submitted" || e.kind === "issue_created" ? "new report" : `→ ${STATUS_LABEL[e.status ?? ""] ?? e.status ?? e.type}`}
            <span className="float-right text-xs text-ink-muted">{new Date(e.at).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function IssuePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const poll = usePollInterval();
  const issue = useQuery({ queryKey: ["issue", id, "staff"], queryFn: ({ signal }) => api<Issue>(`/api/v1/issues/${id}`, { signal }), refetchInterval: poll });
  const audit = useQuery({ queryKey: ["admin", "audit", id], queryFn: ({ signal }) => api<AuditOut>(`/api/v1/admin/issues/${id}/audit`, { signal }) });
  const staff = useQuery({ queryKey: ["admin", "staff"], queryFn: ({ signal }) => api<{ items: { id: string; display_name: string; role: string }[] }>(`/api/v1/admin/staff?town_id=${TOWN}`, { signal }), staleTime: 300_000 });
  const [pending, setPending] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [assignee, setAssignee] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setPending(null); setReason(""); setMsg(null); }, [id]);

  const refresh = (d?: Issue) => {
    if (d) qc.setQueryData(["issue", id, "staff"], d);
    qc.invalidateQueries({ queryKey: ["admin"] });
    qc.invalidateQueries({ queryKey: ["issue", id] });
  };
  const onErr = (e: unknown) => {
    if (e instanceof ApiError && e.code === "version_conflict") setMsg("Someone else changed this ticket. It has been reloaded - check it and try again.");
    else setMsg(errorMessage(e));
    refresh();
  };
  const act = useMutation({
    mutationFn: async ({ to }: { to: string }) => {
      const v = issue.data!.version;
      if (to === "assigned") return api<Issue>(`/api/v1/admin/issues/${id}/assign`, { json: { staff_id: assignee || staff.data?.items[0]?.id, expected_version: v } });
      return api<Issue>(`/api/v1/admin/issues/${id}/transition`, { json: { to, reason: reason.trim() || null, expected_version: v }, idempotencyKey: newKey() });
    },
    onSuccess: (d) => {
      setPending(null); setReason(""); setMsg(null); refresh(d);
      demoSignal({ type: "transition", id: d.id, ref: d.public_ref, status: d.status });
    },
    onError: onErr,
  });
  const prio = useMutation({
    mutationFn: (priority: string) => api<Issue>(`/api/v1/admin/issues/${id}/priority`, { json: { priority, expected_version: issue.data!.version } }),
    onSuccess: (d) => refresh(d),
    onError: onErr,
  });
  useEffect(() => { if (!assignee && staff.data?.items[0]) setAssignee(staff.data.items[0].id); }, [staff.data, assignee]);
  const openedRef = issue.data?.public_ref;
  useEffect(() => { if (openedRef) demoSignal({ type: "ticket_opened", id, ref: openedRef }); }, [id, openedRef]);

  if (issue.isLoading) return <div className="rounded-2xl border border-line bg-paper p-4"><Spinner /></div>;
  if (!issue.data) return <div className="rounded-2xl border border-line bg-paper p-4 text-alert">Ticket not available.</div>;
  const i = issue.data;
  const choose = (to: string) => {
    setMsg(null);
    if (to === "assigned" || needsReason(i.status, to)) setPending(to);
    else act.mutate({ to });
  };

  return (
    <section aria-labelledby="ip-h" className="rounded-2xl border border-forest/40 bg-paper p-4" data-testid="issue-panel">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 id="ip-h" className="font-mono text-2xl font-bold text-forest">{i.public_ref}</h2>
          <p className="font-semibold">{catLabel(i.category)}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-full p-1.5 hover:bg-sand" aria-label="Close ticket panel"><X className="h-5 w-5" aria-hidden /></button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2"><span data-testid="admin-status"><StatusBadge status={i.status} /></span><span className="text-xs text-ink-muted">version {i.version}</span></div>
      <div className="mt-4">
        <p className="text-xs font-bold uppercase tracking-wide text-ink-muted">Next step</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {i.allowed_next.map((to) => (
            <Button key={to} size="sm" variant={to === "closed" ? "night" : "gold"} disabled={act.isPending} onClick={() => choose(to)} data-testid={`act-${to}`}>
              {to === "acknowledged" && (i.status === "resolved" || i.status === "closed") ? "Reopen" : ACTION_LABEL[to]}
            </Button>
          ))}
          {i.allowed_next.length === 0 && <span className="text-sm text-ink-muted">No further steps.</span>}
        </div>
        {pending && (
          <form className="mt-3 space-y-2 rounded-xl bg-sand p-3" onSubmit={(e) => { e.preventDefault(); act.mutate({ to: pending }); }}>
            {pending === "assigned" ? (
              <>
                <label htmlFor="assignee" className="text-sm font-semibold">Assign to</label>
                <select id="assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)} className="w-full rounded-lg border border-line bg-paper px-2 py-2">
                  {staff.data?.items.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}
                </select>
              </>
            ) : (
              <>
                <label htmlFor="reason" className="text-sm font-semibold">Reason (required, shown to the resident)</label>
                <textarea id="reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border border-line bg-paper px-2 py-2" />
              </>
            )}
            <div className="flex gap-2">
              <Button size="sm" variant="gold" type="submit" disabled={act.isPending || (pending !== "assigned" && reason.trim().length < 3)} data-testid="confirm-action">
                Confirm {pending === "assigned" ? "assignment" : ACTION_LABEL[pending]?.toLowerCase() ?? pending}
              </Button>
              <Button size="sm" variant="night" type="button" onClick={() => setPending(null)}>Cancel</Button>
            </div>
          </form>
        )}
        {msg && <p role="alert" className="mt-2 rounded-lg bg-alert-50 px-3 py-2 text-sm font-semibold text-alert">{msg}</p>}
      </div>
      <p className="mt-3 whitespace-pre-line text-sm">{i.description}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-ink-muted">
        <dt>Reporter</dt><dd>{i.reporter?.display_name}</dd>
        <dt>Assignee</dt><dd>{i.assigned_staff?.display_name ?? "-"}</dd>
        <dt>Location</dt><dd className="font-mono">{i.location.lat.toFixed(4)}, {i.location.lon.toFixed(4)} ({i.location.source})</dd>
        <dt>Resident's suggestion</dt><dd>{i.suggested_category ? `${catLabel(i.suggested_category)} (${i.suggestion?.source ?? "rules"})` : "-"}</dd>
      </dl>

      {i.attachments[0] && <img src={paneUrl(i.attachments[0].url)} alt="Photo attached by the resident" className="mt-4 max-h-44 w-full rounded-xl object-cover" />}
      <div className="mt-4 flex items-center gap-2 text-sm">
        <label htmlFor="prio" className="text-ink-muted">Priority</label>
        <select id="prio" value={i.priority ?? ""} disabled={prio.isPending} onChange={(e) => e.target.value && prio.mutate(e.target.value)}
          className="rounded-lg border border-line bg-sand px-2 py-1.5">
          <option value="">Not set</option><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option>
        </select>
        {i.suggested_priority && <span className="text-xs text-ink-muted">suggested: {i.suggested_priority}</span>}
      </div>

      <details className="mt-4 rounded-xl border border-line p-3" open>
        <summary className="cursor-pointer font-semibold">Audit record (from the API)</summary>
        {audit.data && (
          <>
            <ol className="mt-2 space-y-1.5 font-mono text-xs" data-testid="audit-record">
              {audit.data.audit.map((a) => (
                <li key={a.id} className="rounded bg-sand px-2 py-1.5">
                  <span className="text-ink-muted">{fmtDateTime(a.ts, { weekday: undefined, second: "2-digit" })}</span>{" "}
                  <span className={a.result === "denied" ? "text-alert" : "text-forest"}>{a.action}</span>{" "}
                  <span className="text-ink-muted">{a.actor ?? "system"}</span>
                  {a.request_id && <span className="block text-ink-muted">req {a.request_id.slice(0, 12)}</span>}
                </li>
              ))}
            </ol>
            <a href={paneUrl(`/api/v1/admin/issues/${id}/audit`)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-forest underline">
              Raw JSON <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          </>
        )}
      </details>
    </section>
  );
}

function ResetDemo() {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const reset = useMutation({
    mutationFn: () => api<{ status: string }>("/api/v1/demo/reset", { method: "POST" }),
    onSuccess: () => { setConfirm(false); useLive.setState({ feed: [] }); qc.invalidateQueries(); },
  });
  if (!confirm) return <Button size="sm" variant="night" onClick={() => setConfirm(true)}><RotateCcw className="h-4 w-4" aria-hidden /> Reset demo</Button>;
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-sand px-3 py-1 text-sm">
      Reset the demo workspace to its seeded state?
      <Button size="sm" variant="danger" onClick={() => reset.mutate()} disabled={reset.isPending} data-testid="confirm-reset">{reset.isPending ? "Resetting…" : "Reset"}</Button>
      <Button size="sm" variant="night" onClick={() => setConfirm(false)}>Cancel</Button>
      {reset.isError && <span className="text-alert">{errorMessage(reset.error)}</span>}
    </span>
  );
}

function Content({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<"announcements" | "events" | "services">("announcements");
  const q = useQuery({ queryKey: ["admin", "content", kind], queryFn: ({ signal }) => api<{ items: ContentItem[]; can_edit: boolean }>(`/api/v1/admin/content/${kind}?town_id=${TOWN}`, { signal }) });
  const [preview, setPreview] = useState<{ item: ContentItem; action: "publish" | "archive" | "unpublish" } | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const pub = useMutation({
    mutationFn: (p: { item: ContentItem; action: string }) => api<ContentItem>(`/api/v1/admin/content/${kind}/${p.item.id}/publish`, { json: { action: p.action, expected_version: p.item.version, confirm: true } }),
    onSuccess: () => { setPreview(null); qc.invalidateQueries(); },
  });
  const create = useMutation({
    mutationFn: () => api<ContentItem>(`/api/v1/admin/content/announcements?town_id=${TOWN}`, { json: { title, body, severity: "info" } }),
    onSuccess: () => { setTitle(""); setBody(""); qc.invalidateQueries({ queryKey: ["admin", "content"] }); },
  });
  return (
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="rounded-2xl border border-line bg-paper p-4">
        <div className="flex flex-wrap items-center gap-2">
          {(["announcements", "events", "services"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={clsx("rounded-full px-3 py-1.5 text-sm font-semibold capitalize", kind === k ? "bg-forest text-white" : "bg-sand")}>{k}</button>
          ))}
          {!isAdmin && <span className="ml-auto text-sm text-ink-muted">Staff can preview; only the Admin role can publish (enforced by the API).</span>}
        </div>
        {q.isLoading && <Spinner />}
        <ul className="mt-3 divide-y divide-line">
          {q.data?.items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
              <span className={clsx("rounded-full px-2 py-0.5 text-xs font-bold uppercase", c.status === "published" ? "bg-forest text-white" : c.status === "draft" ? "bg-gold text-slate" : "bg-sand text-ink-muted")}>{c.status}</span>
              <span className="min-w-0 flex-1 truncate font-semibold">{c.title}</span>
              {q.data.can_edit && (c.status === "published"
                ? <Button size="sm" variant="night" onClick={() => setPreview({ item: c, action: "unpublish" })}>Unpublish</Button>
                : <Button size="sm" variant="gold" onClick={() => setPreview({ item: c, action: "publish" })}>Publish…</Button>)}
            </li>
          ))}
        </ul>
      </section>
      <aside className="space-y-4">
        <SourceCheck isAdmin={isAdmin} />
        {preview && (
          <div className="rounded-2xl border border-forest/40 bg-paper p-4" role="dialog" aria-labelledby="pv-h">
            <h3 id="pv-h" className="font-semibold text-forest">Preview before you {preview.action}</h3>
            <p className="mt-2 font-bold">{preview.item.title}</p>
            <p className="mt-1 whitespace-pre-line text-sm text-slate">{preview.item.body}</p>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="gold" onClick={() => pub.mutate(preview)} disabled={pub.isPending}>Confirm {preview.action}</Button>
              <Button size="sm" variant="night" onClick={() => setPreview(null)}>Cancel</Button>
            </div>
            {pub.isError && <p className="mt-2 text-sm text-alert">{errorMessage(pub.error)}</p>}
          </div>
        )}
        {isAdmin && (
          <form className="space-y-2 rounded-2xl border border-line bg-paper p-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <h3 className="font-semibold">New sample announcement (draft)</h3>
            <label htmlFor="nt" className="block text-sm">Title</label>
            <input id="nt" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className="w-full rounded-lg border border-line bg-sand px-2 py-2" />
            <label htmlFor="nb" className="block text-sm">Text</label>
            <textarea id="nb" value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={4000} className="w-full rounded-lg border border-line bg-sand px-2 py-2" />
            <Button size="sm" variant="gold" type="submit" disabled={create.isPending || title.trim().length < 3 || body.trim().length < 3}
              title={title.trim().length < 3 || body.trim().length < 3 ? "Title and text need at least 3 characters" : undefined}>Save draft</Button>
            {create.isError && <p className="text-sm text-alert">{errorMessage(create.error)}</p>}
            <p className="text-xs text-ink-muted">Drafts are labelled “Sample” and never shown publicly until published.</p>
          </form>
        )}
      </aside>
    </div>
  );
}

function AuditLog() {
  const q = useQuery({ queryKey: ["admin", "audit-log"], queryFn: ({ signal }) => api<{ items: { id: string; ts: string; actor: string | null; action: string; resource_type: string; resource_id: string | null; result: string; request_id: string | null }[] }>(`/api/v1/admin/audit?town_id=${TOWN}&limit=100`, { signal }) });
  return (
    <section className="mt-5 overflow-x-auto rounded-2xl border border-line bg-paper p-4">
      <h2 className="font-semibold">Latest audit events (append-only, newest first)</h2>
      {q.isLoading && <Spinner />}
      <table className="mt-3 w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-ink-muted"><tr><th className="py-2 pr-3">Time</th><th className="pr-3">Actor</th><th className="pr-3">Action</th><th className="pr-3">Resource</th><th className="pr-3">Result</th><th>Request id</th></tr></thead>
        <tbody className="divide-y divide-line font-mono text-xs">
          {q.data?.items.map((a) => (
            <tr key={a.id}>
              <td className="py-2 pr-3 text-ink-muted">{fmtDateTime(a.ts)}</td>
              <td className="pr-3">{a.actor ?? "system"}</td>
              <td className={clsx("pr-3", a.result === "denied" ? "text-alert" : "text-forest")}>{a.action}</td>
              <td className="pr-3 text-ink-muted">{a.resource_type}{a.resource_id ? ` ${a.resource_id.slice(0, 8)}` : ""}</td>
              <td className="pr-3">{a.result}</td>
              <td className="text-ink-muted">{a.request_id?.slice(0, 12)}</td>
            </tr>
          ))}
          {q.data && !q.data.items.length && (
            <tr><td colSpan={6} className="py-3 font-sans text-ink-muted">No audit events yet. Every sign-in, ticket change and report is recorded here.</td></tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

interface JobEventRow { id: string; seq: number; stage: string; status: string; progress: number; message: string | null; ts: string }

/** Re-checks every verified official source page (allowlisted hosts only) and compares checksums. Real network calls. */
function SourceCheck({ isAdmin }: { isAdmin: boolean }) {
  const [jobId, setJobId] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () => api<{ job_id: string }>(`/api/v1/admin/imports?town_id=${TOWN}`, { json: { source_key: "official-pages" }, idempotencyKey: newKey() }),
    onSuccess: (r) => setJobId(r.job_id),
  });
  const events = useQuery({
    queryKey: ["admin", "job", jobId],
    enabled: !!jobId,
    queryFn: ({ signal }) => api<{ items: JobEventRow[]; status: string }>(`/api/v1/admin/jobs/${jobId}/events`, { signal }),
    refetchInterval: (q) => (q.state.data && ["succeeded", "failed", "cancelled"].includes(q.state.data.status) ? false : 1000),
  });
  const items = events.data?.items ?? [];
  const progress = items.length ? items[items.length - 1].progress : 0;
  const running = !!jobId && !["succeeded", "failed", "cancelled"].includes(events.data?.status ?? "queued");
  return (
    <section className="rounded-2xl border border-line bg-paper p-4" aria-labelledby="sc-h" data-testid="source-check">
      <h3 id="sc-h" className="font-semibold">Official source check</h3>
      <p className="mt-1 text-sm text-ink-muted">Fetches each verified page on woolwich.ca / regionofwaterloo.ca and compares it with the stored checksum. Changes are flagged for review, never auto-published.</p>
      {isAdmin ? (
        <Button size="sm" variant="gold" className="mt-3" disabled={start.isPending || running} onClick={() => start.mutate()}>
          {running ? `Checking… ${progress}%` : "Run source check"}
        </Button>
      ) : <p className="mt-2 text-sm text-ink-muted">Only the Admin role can run this (the API enforces it).</p>}
      {start.isError && <p className="mt-2 text-sm text-alert">{errorMessage(start.error)}</p>}
      {jobId && (
        <>
          <div className="mt-3 h-1.5 rounded-full bg-sand"><div className="h-1.5 rounded-full bg-forest transition-all" style={{ width: `${progress}%` }} /></div>
          <p className="mt-1 text-xs text-ink-muted">Job {events.data?.status ?? "queued"}</p>
          <ol className="mt-2 max-h-56 space-y-1 overflow-auto font-mono text-xs">
            {items.filter((e) => e.message).map((e) => <li key={e.id} className="rounded bg-sand px-2 py-1">{e.message}</li>)}
          </ol>
        </>
      )}
    </section>
  );
}
