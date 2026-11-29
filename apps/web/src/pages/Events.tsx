import { useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, CalendarDays, CalendarPlus, ExternalLink, MapPin } from "lucide-react";
import { api, type EventItem } from "../lib/api";
import { useEvents, useTown } from "../lib/queries";
import { fmtDateTime, fmtTime } from "../lib/format";
import { Badge, Empty, ErrorState, PageHeader, SourceNote, Spinner } from "../components/ui";
import TownMap from "../components/TownMap";

const TABS = [
  { id: "today", label: "Today" },
  { id: "weekend", label: "This weekend" },
  { id: "upcoming", label: "Calendar" },
];

function EventBadges({ e }: { e: EventItem }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {e.is_sample ? <Badge tone="sample">Sample event · fictional</Badge> : <Badge tone="verified">Township listing</Badge>}
      {e.event_status === "cancelled" && <Badge tone="alert">Cancelled</Badge>}
      {e.event_status === "updated" && <Badge tone="lake">Updated</Badge>}
    </span>
  );
}

function EventCard({ e }: { e: EventItem }) {
  const photo = e.venue?.photo;
  return (
    <article className={clsx("flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper shadow-[var(--shadow-soft)]", e.event_status === "cancelled" && "opacity-75")}>
      {photo ? (
        <img src={photo.small} alt="" loading="lazy" className="h-44 w-full object-cover" />
      ) : (
        <div className="grid h-44 place-items-center bg-[linear-gradient(135deg,#E8F1EA,#FBF0DA)] text-forest" aria-hidden>
          <CalendarDays className="h-10 w-10 opacity-80" />
        </div>
      )}
      <div className="flex flex-1 flex-col p-5">
        <EventBadges e={e} />
        <h3 className={clsx("mt-2 text-xl font-semibold text-forest", e.event_status === "cancelled" && "line-through")}>
          <Link to={`/events/${e.id}`} className="hover:underline">{e.title}</Link>
        </h3>
        <p className="mt-1 font-semibold">{fmtDateTime(e.start_at)}{e.end_at ? `–${fmtTime(e.end_at)}` : ""} <span className="text-sm font-normal text-ink-muted">(Toronto time)</span></p>
        <p className="mt-1 flex items-center gap-1 text-sm text-ink-muted"><MapPin className="h-4 w-4" aria-hidden />{e.venue?.name ?? "Location on the official listing"}</p>
        <p className="mt-2 line-clamp-2 text-sm text-ink-muted">{e.description}</p>
      </div>
    </article>
  );
}

export default function Events() {
  const [sp, setSp] = useSearchParams();
  const q = (sp.get("q") ?? "").trim().toLowerCase();
  const range = sp.get("range") ?? (q ? "upcoming" : "weekend");
  const events = useEvents(range);
  const shown = useMemo(() => (events.data?.items ?? []).filter((e) =>
    !q || `${e.title} ${e.description} ${e.venue?.name ?? ""} ${e.category}`.toLowerCase().includes(q)), [events.data, q]);
  const town = useTown();
  const dc = town.data?.demo_calendar;
  const venues = useMemo(() => {
    const m = new Map<string, NonNullable<EventItem["venue"]>>();
    shown.forEach((e) => e.venue?.location && m.set(e.venue.id, e.venue));
    return [...m.values()].map((v) => ({
      id: v.id, name: v.name, category: "event", description: "", location: v.location, address: null, phone: null, website: null,
      landmark: true, accessibility: null, hours: null, photo: v.photo, osm_id: null, source: null, updated_at: "",
    }));
  }, [shown]);

  return (
    <div className="mx-auto max-w-[1380px] px-4 py-10 lg:px-8">
      <PageHeader eyebrow="Events & local life" title="What's on">
        Township listings link to the official calendar. Items marked <strong>Sample</strong> are fictional demo events on a fixed demo calendar
        {dc && <> (demo “today” is {new Date(dc.today + "T12:00:00").toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric" })})</>} - they are not happening now.
      </PageHeader>
      <div role="tablist" aria-label="Time range" className="mb-6 inline-flex rounded-full border border-line bg-paper p-1">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={range === t.id} onClick={() => setSp({ range: t.id })}
            className={clsx("rounded-full px-5 py-2 font-semibold", range === t.id ? "bg-forest text-white" : "hover:bg-sand")}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div>
          {events.isLoading && <Spinner />}
          {events.isError && <ErrorState message="Could not load events." onRetry={() => events.refetch()} />}
          {q && (
            <p className="mb-3 text-sm">Showing events matching “{sp.get("q")}”. <button type="button" className="font-semibold text-forest underline" onClick={() => setSp({ range })}>Clear search</button></p>
          )}
          {events.data && shown.length === 0 && (
            <Empty>No events {q ? "match that search" : "in this range"}. Try <button type="button" className="font-semibold text-forest underline" onClick={() => setSp({ range: "upcoming" })}>the full calendar</button>.</Empty>
          )}
          <ol className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
            {shown.map((e) => <li key={e.id}><EventCard e={e} /></li>)}
          </ol>
        </div>
        <aside className="lg:sticky lg:top-24 lg:self-start" aria-label="Event venues map">
          <div className="h-[380px] overflow-hidden rounded-[var(--radius-card)] border border-line">
            <TownMap variant="explore" places={venues} showLabels highlightIds={venues.map((v) => v.id)} className="h-full w-full"
              ariaLabel="Map of event venues. The same venues are listed on each event card." />
          </div>
          <p className="mt-2 text-sm text-ink-muted">Venues with a mapped location. Township listings without a confirmed venue are not pinned.</p>
        </aside>
      </div>
    </div>
  );
}

export function EventDetail() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["event", id], queryFn: ({ signal }) => api<EventItem>(`/api/v1/events/${id}`, { signal }) });
  if (q.isLoading) return <div className="mx-auto max-w-3xl px-4 py-10"><Spinner /></div>;
  if (q.isError || !q.data) return <div className="mx-auto max-w-3xl px-4 py-10"><ErrorState message="Event not found." /></div>;
  const e = q.data;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link to="/events" className="mb-6 inline-flex items-center gap-1 font-semibold text-forest"><ArrowLeft className="h-4 w-4" aria-hidden /> All events</Link>
      <EventBadges e={e} />
      <h1 className={clsx("mt-2 text-4xl font-semibold text-forest", e.event_status === "cancelled" && "line-through")}>{e.title}</h1>
      {e.venue?.photo && (
        <figure className="mt-5 overflow-hidden rounded-[var(--radius-card)]">
          <img src={e.venue.photo.file} alt={`Photo of ${e.venue.name}`} className="max-h-96 w-full object-cover" />
          <figcaption className="bg-paper px-3 py-1 text-xs text-ink-muted">{e.venue.photo.author} · {e.venue.photo.license} (Wikimedia Commons)</figcaption>
        </figure>
      )}
      <dl className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-line bg-paper p-4"><dt className="text-sm text-ink-muted">When (America/Toronto)</dt><dd className="font-bold">{fmtDateTime(e.start_at)}{e.end_at ? ` – ${fmtTime(e.end_at)}` : ""}</dd></div>
        <div className="rounded-2xl border border-line bg-paper p-4"><dt className="text-sm text-ink-muted">Where</dt><dd className="font-bold">{e.venue ? <Link className="underline" to={`/explore?place=${e.venue.id}`}>{e.venue.name}</Link> : "See the official listing"}</dd></div>
        <div className="rounded-2xl border border-line bg-paper p-4"><dt className="text-sm text-ink-muted">Organiser</dt><dd className="font-bold">{e.organizer ?? "Not listed"}</dd></div>
        <div className="rounded-2xl border border-line bg-paper p-4"><dt className="text-sm text-ink-muted">Accessibility</dt><dd className="font-bold">{e.accessibility_note ?? "Not confirmed - ask the organiser"}</dd></div>
      </dl>
      <p className="mt-6 text-lg">{e.description}</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <a href={`/api/v1/events/${e.id}/calendar.ics`} className="inline-flex items-center gap-2 rounded-full bg-forest px-5 py-2.5 font-semibold text-white"><CalendarPlus className="h-4 w-4" aria-hidden /> Download .ics</a>
        {e.registration_url && <a href={e.registration_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full border border-line px-5 py-2.5 font-semibold">Official listing <ExternalLink className="h-4 w-4" aria-hidden /></a>}
      </div>
      <SourceNote source={e.source} />
    </div>
  );
}
