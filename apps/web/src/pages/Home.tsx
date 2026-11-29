import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Bus, CalendarDays, FileText, Compass, Library, MapPin, Megaphone, Recycle, Route, Search, Trees, TriangleAlert, Users, X, Accessibility, Phone } from "lucide-react";
import clsx from "clsx";
import TownMap from "../components/TownMap";
import DemoLogin from "../components/DemoLogin";
import { Badge, Button, SourceNote } from "../components/ui";
import { api, errorMessage, TOWN, type Citation, type Place } from "../lib/api";
import { useT } from "../lib/i18n";
import { useAnnouncements, useEvents, usePlaces, useTown } from "../lib/queries";
import { CATEGORY_LABEL, fmtDateTime } from "../lib/format";
import { cardHref } from "../components/ConciergeChat";
import { useUI } from "../state/ui";
import { PANE } from "../lib/api";
import { roleOf, useSession } from "../lib/session";
import { greeting, HomeKpis, NeedsAttention, StartDemoLink, WeatherRail } from "../components/HomeConsole";

function HeroSearch() {
  const t = useT();
  const [q, setQ] = useState("");
  const search = useMutation({
    mutationFn: (query: string) => api<{ results: Citation[] }>("/api/v1/search", { json: { town_id: TOWN, query, limit: 8 } }),
  });
  return (
    <div className="relative">
      <form role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) search.mutate(q.trim()); }}
        className="flex items-center gap-2 rounded-full border border-line bg-paper p-1 pl-4 transition-colors focus-within:border-forest">
        <Search className="h-5 w-5 shrink-0 text-forest" aria-hidden />
        <label htmlFor="hero-search" className="sr-only">{t("What are you looking for today?")}</label>
        <input id="hero-search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={200}
          placeholder={t("What are you looking for today?")} className="min-w-0 flex-1 bg-transparent py-2 outline-none placeholder:text-ink-muted/80" />
        <Button type="submit" size="sm" className="shrink-0">{t("Search")}</Button>
      </form>
      {(search.data || search.isError) && (
        <div className="absolute inset-x-0 top-full z-20 mt-2 rounded-2xl border border-line bg-paper p-3 shadow-[var(--shadow-lift)]" aria-live="polite">
          <div className="mb-1 flex items-center justify-between px-1">
            <p className="text-sm font-bold text-ink-muted">{search.isError ? errorMessage(search.error) : `${search.data!.results.length} published records`}</p>
            <button type="button" onClick={() => search.reset()} aria-label="Close results" className="rounded-full p-1 hover:bg-sand"><X className="h-4 w-4" aria-hidden /></button>
          </div>
          {search.data?.results.length === 0 && <p className="px-1 py-2">Nothing found. Try "library", "garbage" or "parking".</p>}
          <ul className="max-h-80 overflow-y-auto">
            {search.data?.results.map((r) => (
              <li key={r.record_id}>
                <Link to={cardHref(r)} className="block rounded-xl px-3 py-2 hover:bg-sand">
                  <span className="text-xs font-bold uppercase tracking-wide text-lake-700">{r.record_type} · {CATEGORY_LABEL[r.category] ?? r.category}</span>
                  <span className="block font-semibold">{r.title}</span>
                  <span className="line-clamp-1 block text-sm text-ink-muted">{r.excerpt}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function LandmarkCard({ place, onClose }: { place: Place; onClose: () => void }) {
  return (
    <div className="anim-in absolute bottom-4 left-4 right-4 z-10 overflow-hidden rounded-2xl bg-paper shadow-[var(--shadow-lift)] sm:right-auto sm:w-[360px]" role="dialog" aria-label={place.name}>
      {place.photo && (
        <figure className="relative">
          <img src={place.photo.small} alt={`Photo: ${place.name}`} className="h-40 w-full object-cover" />
          <figcaption className="absolute bottom-0 right-0 bg-black/55 px-2 py-0.5 text-[10px] text-white">
            {place.photo.author} · <a className="underline" href={place.photo.source_page} target="_blank" rel="noopener noreferrer">{place.photo.license}</a>
          </figcaption>
        </figure>
      )}
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-xl font-semibold text-forest">{place.name}</h3>
          <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-sand" aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
        </div>
        {place.address && <p className="mt-1 flex items-center gap-1 text-sm"><MapPin className="h-4 w-4 text-lake" aria-hidden />{place.address}</p>}
        <p className="mt-2 line-clamp-3 text-sm text-ink-muted">{place.description}</p>
        <SourceNote source={place.source} compact />
        <Link to={`/explore?place=${place.id}`} className="mt-3 inline-flex items-center gap-1 font-semibold text-forest underline">Open in Explore <ArrowRight className="h-4 w-4" aria-hidden /></Link>
      </div>
    </div>
  );
}

const SERVICE_TILES = [
  { cat: "waste", icon: Recycle, label: "Waste & Recycling" },
  { cat: "roads", icon: Route, label: "Roads" },
  { cat: "permits", icon: FileText, label: "Permits" },
  { cat: "community_support", icon: Users, label: "Community Support" },
  { cat: "library", icon: Library, label: "Library" },
  { cat: "recreation", icon: Trees, label: "Recreation" },
  { cat: "accessibility", icon: Accessibility, label: "Accessibility" },
  { cat: "town_contacts", icon: Phone, label: "Town Contacts" },
];

export default function Home() {
  const t = useT();
  const nav = useNavigate();
  const town = useTown();
  const places = usePlaces({ includeBusinesses: false });
  const weekend = useEvents("weekend");
  const today = useEvents("today");
  const ann = useAnnouncements();
  const reduceMotion = useUI((s) => s.reduceMotion);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode3d, setMode3d] = useState(true);
  const [introKey, setIntroKey] = useState(0);
  const landmarks = useMemo(() => (places.data?.items ?? []).filter((p) => p.landmark && p.location), [places.data]);
  const sel = landmarks.find((p) => p.id === selected) ?? null;
  const dc = town.data?.demo_calendar;
  const session = useSession();
  const role = roleOf(session.data);
  const firstName = session.data?.user?.display_name.split(" ")[0];
  const demoDate = dc ? new Date(dc.today + "T12:00:00").toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : null;

  const staff = role === "staff" || role === "admin";
  return (
    <>
      <section className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(ellipse_at_top_left,rgba(232,163,61,0.16),transparent_60%)]" aria-hidden />
        <div className="relative mx-auto max-w-[1480px] px-4 pb-10 pt-5 lg:px-8">
          {/* Slim header band: greeting + two actions. The dashboard below owns the first viewport. */}
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <p className="micro text-forest">St. Jacobs · Township of Woolwich, Ontario</p>
              <h1 className="mt-1 font-display text-3xl font-semibold leading-tight text-slate sm:text-[2.4rem]" data-testid="greeting">
                {firstName ? `${greeting()}, ${firstName}.` : t("Your town, one place.")}
              </h1>
              <p className="mt-1 text-sm text-ink-muted">
                {staff ? "What needs attention in the demo workspace today." : "Find places and services, report a problem in under a minute, and watch it get fixed."}
                {demoDate && <> <span className="whitespace-nowrap">Demo calendar: <strong className="text-slate">{demoDate}</strong>.</span></>}
              </p>
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              {!PANE && <StartDemoLink className="flex-1 sm:flex-none" />}
              {staff
                ? <Button size="lg" variant="secondary" className="flex-1 sm:flex-none" onClick={() => nav("/admin")}>Open staff console</Button>
                : <Button size="lg" variant="secondary" className="flex-1 sm:flex-none" onClick={() => nav("/report")}><TriangleAlert className="h-5 w-5 text-gold" aria-hidden /> {t("Report an issue")}</Button>}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="min-w-0 space-y-4">
              <HomeKpis role={role} />
              {/* Desktop/tablet: interactive 3D miniature. Phones: static photo + list (no WebGL). */}
              <div className="relative hidden h-[min(500px,54vh)] min-h-[380px] overflow-hidden rounded-[1.5rem] border border-line bg-paper shadow-[var(--shadow-lift)] md:block">
                <TownMap key={`${mode3d}-${introKey}`} variant="hero" threeD={mode3d} intro={mode3d && !reduceMotion} places={landmarks} showLabels
                  selectedId={selected} onSelect={setSelected} className="h-full w-full" ariaLabel="Interactive miniature map of St. Jacobs. Landmarks are buttons; the same places are listed below." />
                <p className="micro absolute left-4 top-4 max-w-[55%] rounded-lg border border-line bg-cream/85 px-2.5 py-1.5 !text-[10px] text-slate backdrop-blur">
                  {mode3d ? "Illustrative 3D model · heights estimated (amber = mapped OSM height)" : "2D map · OpenStreetMap data"}
                </p>
                <div className="absolute right-4 top-4 flex gap-2">
                  {mode3d && !reduceMotion && <Button size="sm" variant="night" onClick={() => setIntroKey((k) => k + 1)}>Replay</Button>}
                  <Button size="sm" variant="night" onClick={() => setMode3d((v) => !v)}>{mode3d ? "2D map" : "3D model"}</Button>
                </div>
                {sel && <LandmarkCard place={sel} onClose={() => setSelected(null)} />}
              </div>
              <figure className="overflow-hidden rounded-[1.25rem] border border-line md:hidden">
                <img src="/photos/st-jacobs-aerial-sm.webp" alt="Aerial photo of St. Jacobs in autumn" className="h-44 w-full object-cover" />
                <figcaption className="bg-paper px-3 py-1.5 text-xs text-ink-muted">Aerial view of St. Jacobs · Saskia2586, CC BY-SA 3.0 (Wikimedia Commons)</figcaption>
              </figure>
              <ul className="flex gap-2 overflow-x-auto pb-1 no-scrollbar" aria-label="Landmarks">
                {landmarks.map((p) => (
                  <li key={p.id} className="shrink-0">
                    <button type="button" aria-pressed={selected === p.id}
                      onClick={() => (window.matchMedia("(min-width: 768px)").matches ? setSelected(p.id) : nav(`/explore?place=${p.id}`))}
                      className={clsx("rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors duration-150", selected === p.id ? "border-forest bg-forest text-white" : "border-line bg-paper hover:bg-sand")}>
                      {p.name.replace(/ \(.*\)$/, "")}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <aside className="flex min-w-0 flex-col gap-4" aria-label="Side panel">
              <WeatherRail />
              <HeroSearch />
              <div className="min-h-0 flex-1"><NeedsAttention role={role} /></div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => nav("/explore")}><Compass className="h-4 w-4" aria-hidden /> {t("Explore town")}</Button>
                <Button variant="secondary" size="sm" onClick={() => nav("/services")}><Search className="h-4 w-4" aria-hidden /> {t("Find a service")}</Button>
              </div>
            </aside>
          </div>
        </div>
      </section>

      <section aria-labelledby="today-title" className="border-y border-line bg-paper/40">
        <div className="mx-auto max-w-[1480px] px-4 py-6 lg:px-8">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="today-title" className="text-2xl font-semibold text-forest">{t("Today in Town")}</h2>
            {demoDate && <p className="text-sm text-ink-muted">Events use the demo calendar date: <strong className="text-slate">{demoDate}</strong>.</p>}
          </div>
          {/* A wrapping grid, not a hidden-scrollbar strip: async inserts used to make scroll-snap jump to the last card. */}
          <ul className="stagger grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(ann.data?.items ?? []).map((a) => (
              <li key={a.id} className="rounded-2xl border border-line bg-paper p-4">
                <div className="flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-gold-700" aria-hidden />
                  {a.is_sample ? <Badge tone="sample">Sample notice</Badge> : <Badge tone="verified">Township notice</Badge>}
                </div>
                <Link to={`/notices/${a.id}`} className="mt-2 block font-bold hover:underline">{a.title}</Link>
                <p className="mt-1 line-clamp-2 text-sm text-ink-muted">{a.body}</p>
                {a.source?.url && <a className="mt-1 inline-block text-sm font-semibold text-forest underline" href={a.source.url} target="_blank" rel="noopener noreferrer">Official notice</a>}
              </li>
            ))}
            {[...(today.data?.items ?? []), ...(weekend.data?.items ?? [])].slice(0, 5).map((e) => (
              <li key={e.id + "t"} className="rounded-2xl border border-line bg-paper p-4">
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-lake" aria-hidden />
                  {e.is_sample ? <Badge tone="sample">Sample event</Badge> : <Badge tone="verified">Township listing</Badge>}
                  {e.event_status !== "scheduled" && <Badge tone="alert">{e.event_status}</Badge>}
                </div>
                <Link to={`/events/${e.id}`} className="mt-2 block font-bold hover:underline">{e.title}</Link>
                <p className="text-sm text-ink-muted">{fmtDateTime(e.start_at)}{e.venue ? ` · ${e.venue.name}` : ""}</p>
              </li>
            ))}
            <li className="rounded-2xl border border-line bg-paper p-4">
              <div className="flex items-center gap-2"><Library className="h-4 w-4 text-lake" aria-hidden /><Badge tone="verified">Library</Badge></div>
              <p className="mt-2 font-bold">St. Jacobs Library</p>
              <p className="text-sm text-ink-muted">29 Queensway Dr · 519-664-3443.</p>
              <p className="mt-1 text-sm"><a className="font-semibold text-forest underline" href="https://www.rwlibrary.ca/" target="_blank" rel="noopener noreferrer">Branch hours (Region of Waterloo Library)</a> · <Link className="font-semibold text-forest underline" to="/explore?cat=library">On the map</Link></p>
            </li>
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-[1480px] px-4 pt-12 lg:px-8" aria-label="Sample roles">
        <div className="rounded-[2rem] border border-line bg-paper p-6 shadow-[var(--shadow-soft)] lg:p-8">
          <DemoLogin redirect={{ staff: "/admin", admin: "/admin" }} />
        </div>
      </section>

      <section className="mx-auto max-w-[1480px] px-4 pt-14 lg:px-8" aria-labelledby="svc-title">
        <div className="flex items-end justify-between">
          <h2 id="svc-title" className="text-3xl font-semibold text-forest">Popular services</h2>
          <Link to="/services" className="font-semibold text-forest underline">All services</Link>
        </div>
        <ul className="stagger mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {SERVICE_TILES.map(({ cat, icon: Icon, label }) => (
            <li key={cat}>
              <Link to={`/services?category=${cat}`} className="flex h-full items-center gap-3 rounded-2xl border border-line bg-paper p-4 font-bold transition-colors duration-150 hover:border-forest/40 hover:bg-sand">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-forest-50 text-forest"><Icon className="h-6 w-6" aria-hidden /></span>
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-[1480px] px-4 pt-14 lg:px-8" aria-labelledby="see-title">
        <h2 id="see-title" className="text-3xl font-semibold text-forest">See the village</h2>
        <p className="mt-1 text-ink-muted">Real photographs from Wikimedia Commons, credited on each image.</p>
        <ul className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {landmarks.filter((p) => p.photo).slice(0, 4).map((p) => (
            <li key={p.id}>
              <Link to={`/explore?place=${p.id}`} className="group block overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper">
                <img src={p.photo!.small} alt={`Photo: ${p.name}`} loading="lazy" className="h-48 w-full object-cover transition-transform duration-500 group-hover:scale-105" />
                <div className="p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-lake-700">{CATEGORY_LABEL[p.category]}</p>
                  <p className="text-lg font-bold text-slate">{p.name}</p>
                  <p className="mt-1 text-[11px] text-ink-muted">Photo: {p.photo!.author} · {p.photo!.license}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-6 flex items-center gap-2 text-sm text-ink-muted"><Bus className="h-4 w-4" aria-hidden /> Getting here: GRT Route 21 runs between Elmira and Waterloo (Township of Woolwich). <Link className="underline" to="/services?q=transit">Details</Link></p>
      </section>
    </>
  );
}
