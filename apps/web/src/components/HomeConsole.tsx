import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertTriangle, ArrowRight, CalendarDays, ChevronRight, CloudSun, FileText, Megaphone } from "lucide-react";
import { api, type Issue } from "../lib/api";
import { fmtDateTime, ISSUE_CATEGORIES, STATUS_LABEL } from "../lib/format";
import { fmtHours, openCount, useAttention, useMetrics, useTownSummary, useWeather, type Weather } from "../lib/insights";
import { useAnnouncements, useEvents } from "../lib/queries";
import { KpiCard } from "./Kpi";
import { Badge, StatusBadge } from "./ui";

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

/** Four KPI cards. Each number comes from an API response; each caption says how it is computed. */
export function HomeKpis({ role }: { role: Role }) {
  const staff = role === "staff" || role === "admin";
  const m = useMetrics(staff);
  const summary = useTownSummary();
  const weather = useWeather();
  const mine = useQuery({ queryKey: ["me", "issues"], enabled: role === "resident",
    queryFn: ({ signal }) => api<{ items: Issue[] }>("/api/v1/me/issues", { signal }) });
  const w = weather.data;
  const sum = summary.data;
  const weatherCard = (
    <KpiCard key="weather" label="Weather now" loading={weather.isLoading} testId="kpi-weather"
      value={weatherValue(w)}
      sub={w?.status === "unavailable" || weather.isError ? "Weather service unavailable" : w ? `${w.condition}${w.feels_like_c != null ? ` · feels ${Math.round(w.feels_like_c)}°C` : ""}${w.status === "stale" ? " · last reading" : ""}` : undefined}
      how={`Live, not the demo date: ${w?.source.name ?? "Open-Meteo"} current conditions for St. Jacobs${w ? `, ${weatherObserved(w)}` : ""}. Cached 10 min on our server.`} />
  );
  if (staff) {
    const d = m.data?.durations;
    return (
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Key figures" data-testid="home-kpis">
        <KpiCard label="Open tickets" loading={m.isLoading} value={openCount(m.data) ?? "-"} testId="home-kpi-open"
          how="Submitted + acknowledged + assigned + in progress, counted in the tickets table." />
        <KpiCard label="Awaiting acknowledgement" loading={m.isLoading} value={m.data?.status_counts.submitted ?? "-"}
          how="Tickets whose current status is Submitted." />
        <KpiCard label="Median to acknowledge" loading={m.isLoading}
          value={d?.acknowledge.median_hours != null ? fmtHours(d.acknowledge.median_hours) : "-"}
          sub={d ? (d.acknowledge.median_hours != null ? `${d.acknowledge.sample_size} tickets` : `needs ${d.acknowledge.min_sample}, have ${d.acknowledge.sample_size}`) : undefined}
          how="Submitted to first Acknowledged, from the transition log timestamps." />
        <KpiCard label="Median to resolve" loading={m.isLoading}
          value={d?.resolve.median_hours != null ? fmtHours(d.resolve.median_hours) : "-"}
          sub={d ? (d.resolve.median_hours != null ? `${d.resolve.sample_size} tickets` : `not enough data: ${d.resolve.sample_size} of ${d.resolve.min_sample}`) : undefined}
          how="Submitted to first Resolved, from the transition log. Shown only from 3 resolved tickets." />
      </ul>
    );
  }
  const myOpen = mine.data?.items.filter((i) => !["resolved", "closed"].includes(i.status)).length;
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Key figures" data-testid="home-kpis">
      {weatherCard}
      <KpiCard label="Events this weekend" loading={summary.isLoading} value={sum?.events_weekend.total ?? "-"} testId="home-kpi-weekend"
        sub={sum ? `${sum.events_weekend.official} Township · ${sum.events_weekend.sample} sample` : undefined}
        how="Published events on the demo weekend (Sat 28 - Sun 29 Nov 2026), counted in the events table." />
      {role === "resident" ? (
        <KpiCard label="Your open requests" loading={mine.isLoading} value={myOpen ?? "-"}
          sub={mine.data ? `${mine.data.items.length} in total` : undefined}
          how="Your own requests that are not yet resolved or closed. Nobody else's reports are counted here." />
      ) : (
        <KpiCard label="Services listed" loading={summary.isLoading} value={sum?.services.total ?? "-"}
          sub={sum ? `${sum.services.verified_source} with a checked official source` : undefined}
          how="Published service pages; 'checked' means it links to woolwich.ca or regionofwaterloo.ca with a check date." />
      )}
      <KpiCard label="Open reports in town" loading={summary.isLoading} value={sum?.reports.open ?? "-"} testId="home-kpi-reports"
        sub={sum ? `${sum.reports.resolved_or_closed} resolved or closed` : undefined}
        how="Town-wide count only (no locations or text), including 7 seeded sample tickets." />
    </ul>
  );
}

interface Row { key: string; to: string; icon: React.ReactNode; title: string; reason: string; badge?: React.ReactNode; tone: "alert" | "gold" | "muted" }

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
        badge: <StatusBadge status={a.status} className="!text-xs" />, tone: a.severity >= 3 ? "alert" : a.severity === 2 ? "gold" : "muted",
      }));
    }
    const out: Row[] = [];
    for (const i of mine.data?.items ?? []) {
      if (["resolved", "closed"].includes(i.status) && Date.now() - new Date(i.updated_at).getTime() > 3 * 86400_000) continue;
      out.push({ key: i.id, to: `/requests/${i.id}`, icon: <FileText className="h-4 w-4" aria-hidden />,
        title: `Your request ${i.public_ref} · ${catLabel(i.category)}`, reason: `Status: ${STATUS_LABEL[i.status]} · updated ${fmtDateTime(i.updated_at)}`,
        badge: <StatusBadge status={i.status} className="!text-xs" />, tone: i.status === "resolved" ? "muted" : "gold" });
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
  return (
    <section aria-labelledby="na-title" className="flex h-full flex-col rounded-[1.5rem] border border-line bg-paper p-4 shadow-[var(--shadow-soft)]" data-testid="home-attention">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="na-title" className="text-xl font-semibold text-forest">Needs attention</h2>
        {staff ? <Link to="/admin" className="text-sm font-semibold text-forest underline">Staff console</Link> : <Link to="/events" className="text-sm font-semibold text-forest underline">All events</Link>}
      </div>
      <p className="text-xs text-ink-muted">
        {staff ? "Open tickets matching fixed rules (unacknowledged, high priority, accessibility, no change for 72 h). No AI involved."
          : "Notices in effect, changed or cancelled events this weekend" + (role === "resident" ? ", and your own requests." : ".")}
      </p>
      {loading && <p className="mt-3 animate-pulse text-sm text-ink-muted">Loading…</p>}
      {!loading && rows.length === 0 && <p className="mt-3 rounded-xl bg-cream p-3 text-sm text-ink-muted">Nothing needs attention right now.</p>}
      <ul className="mt-2 divide-y divide-line overflow-auto">
        {rows.slice(0, 7).map((r) => (
          <li key={r.key}>
            <Link to={r.to} className="group flex items-start gap-3 rounded-xl px-2 py-2.5 hover:bg-forest-50">
              <span className={clsx("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg",
                r.tone === "alert" ? "bg-alert-50 text-alert" : r.tone === "gold" ? "bg-gold-50 text-gold-700" : "bg-sand text-slate")}>{r.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.title}</span>{r.badge}</span>
                <span className="block text-sm text-ink-muted">{r.reason}</span>
              </span>
              <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-ink-muted group-hover:text-forest" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Weather card for the Today strip: live "now" reading with source and observation time, or a labelled unavailable state. */
export function WeatherNow() {
  const q = useWeather();
  const w = q.data;
  const down = q.isError || w?.status === "unavailable";
  return (
    <li className="rounded-2xl border border-line bg-cream p-4" data-testid="weather-now">
      <div className="flex items-center gap-2">
        <CloudSun className="h-4 w-4 text-lake" aria-hidden />
        <Badge tone="community">Weather · now</Badge>
        {w?.status === "stale" && <Badge tone="gold">Last reading</Badge>}
      </div>
      {q.isLoading && <p className="mt-2 animate-pulse text-sm text-ink-muted">Fetching current conditions…</p>}
      {down && (
        <>
          <p className="mt-2 font-bold">Weather unavailable</p>
          <p className="text-sm text-ink-muted">{w?.reason ?? "The weather service could not be reached."} Nothing is estimated.</p>
        </>
      )}
      {w && !down && w.temperature_c != null && (
        <>
          <p className="mt-2 font-bold">{Math.round(w.temperature_c)}°C · {w.condition}</p>
          <p className="text-sm text-ink-muted">
            {w.feels_like_c != null && <>Feels like {Math.round(w.feels_like_c)}°C · </>}
            {w.wind_kmh != null && <>wind {Math.round(w.wind_kmh)} km/h</>}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Real time, not the demo date. {weatherObserved(w)} · <a className="underline" href={w.source.url} target="_blank" rel="noopener noreferrer">{w.source.name}</a> ({w.source.license})
          </p>
        </>
      )}
    </li>
  );
}

export function StartDemoLink({ className }: { className?: string }) {
  return (
    <Link to="/live-demo" data-testid="start-live-demo"
      className={clsx("inline-flex items-center justify-center gap-2 rounded-full bg-gold px-6 py-3.5 text-lg font-semibold text-slate hover:brightness-95", className)}>
      Start live demo <ArrowRight className="h-5 w-5" aria-hidden />
    </Link>
  );
}
