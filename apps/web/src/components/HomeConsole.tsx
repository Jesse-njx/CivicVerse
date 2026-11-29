import { useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, ArrowRight, CalendarDays, ChevronRight, CloudSun, FileText, Megaphone } from "lucide-react";
import { api, type Issue } from "../lib/api";
import { fmtDateTime, ISSUE_CATEGORIES, STATUS_LABEL } from "../lib/format";
import { fmtHours, openCount, useAttention, useMetrics, useTownSummary, useWeather, type Weather } from "../lib/insights";
import { useLiveMarks } from "../lib/motion";
import { useAnnouncements, useEvents } from "../lib/queries";
import { HowPopover, KpiCard } from "./Kpi";
import { Badge, STATUS_HEX, StatusBadge } from "./ui";

type Role = "visitor" | "resident" | "staff" | "admin";
const catLabel = (c: string) => ISSUE_CATEGORIES.find((x) => x.value === c)?.label ?? c;

export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** "Now" weather in words, or the labelled unavailable state. Never tied to the fixed demo date. */
export function weatherValue(w?: Weather) {
  if (!w || w.status === "unavailable" || w.temperature_c == null) return "n/a";
  return `${Math.round(w.temperature_c)}°C`;
}
export function weatherObserved(w?: Weather) {
  if (!w?.observed_local) return "";
  const [, time] = w.observed_local.split("T");
  return time ? `observed ${time} local time` : "";
}

/** Four KPI cards, number first. Each number comes from an API response; the (i) popover says how it is computed. */
export function HomeKpis({ role }: { role: Role }) {
  const staff = role === "staff" || role === "admin";
  const m = useMetrics(staff);
  const summary = useTownSummary();
  const mine = useQuery({ queryKey: ["me", "issues"], enabled: role === "resident",
    queryFn: ({ signal }) => api<{ items: Issue[] }>("/api/v1/me/issues", { signal }) });
  const sum = summary.data;
  if (staff) {
    const d = m.data?.durations;
    return (
      <ul className="stagger grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Key figures" data-testid="home-kpis">
        <KpiCard label="Open tickets" loading={m.isLoading} value={openCount(m.data) ?? "-"} testId="home-kpi-open" tone={STATUS_HEX.assigned}
          sub={m.data ? `${m.data.status_counts.in_progress} in progress` : undefined}
          how="Submitted + acknowledged + assigned + in progress, counted in the tickets table." />
        <KpiCard label="Awaiting ack" loading={m.isLoading} value={m.data?.status_counts.submitted ?? "-"} tone={STATUS_HEX.submitted}
          sub="status: Submitted" how="Tickets whose current status is Submitted." />
        <KpiCard label="Median to ack" loading={m.isLoading} tone={STATUS_HEX.acknowledged}
          value={d?.acknowledge.median_hours != null ? fmtHours(d.acknowledge.median_hours) : "-"}
          sub={d ? (d.acknowledge.median_hours != null ? `from ${d.acknowledge.sample_size} tickets` : `needs ${d.acknowledge.min_sample}, have ${d.acknowledge.sample_size}`) : undefined}
          how="Submitted to first Acknowledged, from the transition log timestamps." />
        <KpiCard label="Median to resolve" loading={m.isLoading} tone={STATUS_HEX.resolved}
          value={d?.resolve.median_hours != null ? fmtHours(d.resolve.median_hours) : "-"}
          sub={d ? (d.resolve.median_hours != null ? `from ${d.resolve.sample_size} tickets` : `not enough data: ${d.resolve.sample_size} of ${d.resolve.min_sample}`) : undefined}
          how="Submitted to first Resolved, from the transition log. Shown only from 3 resolved tickets." />
      </ul>
    );
  }
  const myOpen = mine.data?.items.filter((i) => !["resolved", "closed"].includes(i.status)).length;
  return (
    <ul className="stagger grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Key figures" data-testid="home-kpis">
      <KpiCard label="Open reports in town" loading={summary.isLoading} value={sum?.reports.open ?? "-"} testId="home-kpi-reports" tone={STATUS_HEX.assigned}
        sub={sum ? `${sum.reports.resolved_or_closed} resolved or closed` : undefined}
        how="Town-wide count only (no locations or text), including 9 seeded sample tickets." />
      {role === "resident" ? (
        <KpiCard label="Your open requests" loading={mine.isLoading} value={myOpen ?? "-"} tone={STATUS_HEX.submitted}
          sub={mine.data ? `${mine.data.items.length} in total` : undefined}
          how="Your own requests that are not yet resolved or closed. Nobody else's reports are counted here." />
      ) : (
        <KpiCard label="Events today" loading={summary.isLoading} value={sum?.events_today.total ?? "-"} tone={STATUS_HEX.submitted}
          sub={sum ? `${sum.events_today.official} Township · ${sum.events_today.sample} sample` : undefined}
          how="Published events on the fixed demo date (Fri 27 Nov 2026), counted in the events table." />
      )}
      <KpiCard label="Events this weekend" loading={summary.isLoading} value={sum?.events_weekend.total ?? "-"} testId="home-kpi-weekend" tone={STATUS_HEX.acknowledged}
        sub={sum ? `${sum.events_weekend.official} Township · ${sum.events_weekend.sample} sample` : undefined}
        how="Published events on the demo weekend (Sat 28 - Sun 29 Nov 2026), counted in the events table." />
      <KpiCard label="Services listed" loading={summary.isLoading} value={sum?.services.total ?? "-"} tone={STATUS_HEX.resolved}
        sub={sum ? `${sum.services.verified_source} with a checked source` : undefined}
        how="Published service pages; 'checked' means it links to woolwich.ca or regionofwaterloo.ca with a check date." />
    </ul>
  );
}

interface Row { key: string; to: string; icon: React.ReactNode; title: string; reason: string; badge?: React.ReactNode; tone: "alert" | "gold" | "muted"; status?: string }

/** Needs-attention list. Every row opens a real detail page. */
export function NeedsAttention({ role }: { role: Role }) {
  const staff = role === "staff" || role === "admin";
  const att = useAttention(staff);
  const ann = useAnnouncements();
  const weekend = useEvents("weekend");
  const mine = useQuery({ queryKey: ["me", "issues"], enabled: role === "resident",
    queryFn: ({ signal }) => api<{ items: Issue[] }>("/api/v1/me/issues", { signal }) });

  const rows: Row[] = useMemo(() => {
    if (staff) {
      return (att.data?.items ?? []).map((a) => ({
        key: a.id, to: `/admin?tab=queue&issue=${a.id}`, icon: <AlertTriangle className="h-4 w-4" aria-hidden />,
        title: `${a.public_ref} · ${catLabel(a.category)}`, reason: a.reasons.map((r) => r.label).join(" · "),
        badge: <StatusBadge status={a.status} className="!text-xs" />, tone: a.severity >= 3 ? "alert" : a.severity === 2 ? "gold" : "muted", status: a.status,
      }));
    }
    const out: Row[] = [];
    for (const i of mine.data?.items ?? []) {
      if (["resolved", "closed"].includes(i.status) && Date.now() - new Date(i.updated_at).getTime() > 3 * 86400_000) continue;
      out.push({ key: i.id, to: `/requests/${i.id}`, icon: <FileText className="h-4 w-4" aria-hidden />,
        title: `Your request ${i.public_ref} · ${catLabel(i.category)}`, reason: `Status: ${STATUS_LABEL[i.status]} · updated ${fmtDateTime(i.updated_at)}`,
        badge: <StatusBadge status={i.status} className="!text-xs" />, tone: i.status === "resolved" ? "muted" : "gold", status: i.status });
    }
    for (const a of ann.data?.items ?? []) {
      out.push({ key: a.id, to: `/notices/${a.id}`, icon: <Megaphone className="h-4 w-4" aria-hidden />, title: a.title,
        reason: a.is_sample ? "Sample notice" : "Township notice in effect",
        badge: a.is_sample ? <Badge tone="sample">Sample</Badge> : <Badge tone="verified">Township</Badge>, tone: a.is_sample ? "muted" : "alert" });
    }
    for (const e of weekend.data?.items ?? []) {
      if (e.event_status === "scheduled") continue;
      out.push({ key: e.id, to: `/events/${e.id}`, icon: <CalendarDays className="h-4 w-4" aria-hidden />, title: e.title,
        reason: `${e.event_status === "cancelled" ? "Cancelled" : "Changed"} · ${fmtDateTime(e.start_at)}`,
        badge: e.is_sample ? <Badge tone="sample">Sample event</Badge> : <Badge tone="verified">Township listing</Badge>, tone: "gold" });
    }
    return out;
  }, [staff, att.data, mine.data, ann.data, weekend.data]);

  const loading = staff ? att.isLoading : ann.isLoading || weekend.isLoading;
  const marks = useLiveMarks(useMemo(() => (loading ? undefined : rows.map((r) => ({ id: r.key, status: r.status ?? "" }))), [rows, loading]));
  return (
    <section aria-labelledby="na-title" className="flex h-full flex-col rounded-2xl border border-line bg-paper p-4 shadow-[var(--shadow-soft)]" data-testid="home-attention">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="na-title" className="flex items-center gap-2 text-lg font-bold text-slate"><AlertTriangle className="h-4 w-4 text-gold" aria-hidden /> Needs attention</h2>
        {staff ? <Link to="/admin" className="text-sm font-semibold text-forest underline">Staff console</Link> : <Link to="/events" className="text-sm font-semibold text-forest underline">All events</Link>}
      </div>
      <p className="text-xs text-ink-muted">
        {staff ? "Open tickets matching fixed rules (unacknowledged, high priority, accessibility, no change for 72 h). No AI involved."
          : "Notices in effect, changed or cancelled events this weekend" + (role === "resident" ? ", and your own requests." : ".")}
      </p>
      {loading && <p className="mt-3 animate-pulse text-sm text-ink-muted">Loading…</p>}
      {!loading && rows.length === 0 && <p className="mt-3 rounded-xl bg-sand p-3 text-sm text-ink-muted">Nothing needs attention right now.</p>}
      <ul className="mt-2 divide-y divide-line overflow-auto">
        {rows.slice(0, 7).map((r) => (
          <li key={r.key} className={clsx("rounded-xl", marks[r.key] === "new" ? "row-live" : marks[r.key] === "changed" ? "row-changed" : undefined)}
            style={{ ["--flash" as string]: r.status ? STATUS_HEX[r.status] : undefined }}>
            <Link to={r.to} className="group flex items-start gap-3 rounded-xl px-2 py-2.5 transition-colors duration-150 hover:bg-sand">
              <span className={clsx("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg",
                r.tone === "alert" ? "bg-alert-50 text-alert" : r.tone === "gold" ? "bg-gold-50 text-gold" : "bg-sand text-slate")}>{r.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.title}</span>{r.badge}</span>
                <span className="block text-sm text-ink-muted">{r.reason}</span>
              </span>
              <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-forest" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const WEATHER_CACHE = "cv-weather-last";
function readCached(): Weather | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE);
    return raw ? (JSON.parse(raw) as Weather) : null;
  } catch {
    return null;
  }
}

/**
 * Compact weather row for the side rail. Live reading when available; if the service is unreachable it shows the
 * last reading this browser received (labelled with its observation time), or a quiet one-line note. Never estimated.
 */
export function WeatherRail() {
  const q = useWeather();
  const live = q.data && q.data.status !== "unavailable" && q.data.temperature_c != null ? q.data : null;
  useEffect(() => {
    if (live) try { localStorage.setItem(WEATHER_CACHE, JSON.stringify(live)); } catch { /* storage full or blocked */ }
  }, [live]);
  const cached = !live && !q.isLoading ? readCached() : null;
  const w = live ?? cached;
  const label = live ? (live.status === "stale" ? "Last server reading" : "Weather now") : cached ? "Last known reading" : "Weather";
  return (
    <section className="flex items-center gap-3 rounded-2xl border border-line bg-paper px-4 py-3" data-testid="weather-now" aria-label="Weather">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-forest-50 text-forest"><CloudSun className="h-5 w-5" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <p className="micro text-ink-muted">{label} · St. Jacobs</p>
        {q.isLoading && <p className="h-5 w-32 animate-pulse rounded bg-sand" aria-label="Loading weather" />}
        {w && w.temperature_c != null && (
          <p className="truncate text-sm text-slate">
            <span className="font-mono text-lg font-bold text-slate tnum">{Math.round(w.temperature_c)}°C</span>
            {" "}{w.condition}{w.feels_like_c != null ? ` · feels ${Math.round(w.feels_like_c)}°` : ""}
          </p>
        )}
        {!q.isLoading && !w && <p className="text-sm text-ink-muted">Feed offline right now · nothing estimated</p>}
      </div>
      {w && (
        <HowPopover how={`${live ? "Real time, not the demo date." : "The weather service did not answer; this is the last reading this browser received."} ${weatherObserved(w)} · ${w.source.name} (${w.source.license}). Cached 10 min on our server.`} />
      )}
    </section>
  );
}

export function StartDemoLink({ className }: { className?: string }) {
  return (
    <Link to="/live-demo" data-testid="start-live-demo"
      className={clsx("inline-flex items-center justify-center gap-2 rounded-full bg-gold px-6 py-3 text-lg font-semibold text-slate transition hover:brightness-105", className)}>
      Start live demo <ArrowRight className="h-5 w-5" aria-hidden />
    </Link>
  );
}
