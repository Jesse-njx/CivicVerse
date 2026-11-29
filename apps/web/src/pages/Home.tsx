import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight, Bus, Clock, CalendarDays, FileText, Compass, Library, MapPin, Megaphone, Recycle, Route, Search, Trees, TriangleAlert, Users, X, Accessibility, Phone } from "lucide-react";
import clsx from "clsx";
import TownMap from "../components/TownMap";
import DemoLogin from "../components/DemoLogin";
import { Badge, Button, SourceNote } from "../components/ui";
import { api, errorMessage, TOWN, type Citation, type Issue, type Place } from "../lib/api";
import { TownDiorama, type DioramaHandle } from "../components/TownDiorama";
import type { TownIssue, TownPick, TownPlace, TownStop } from "../scene/town";
import { CountUp, useMedia } from "../components/motion";
import { useT } from "../lib/i18n";
import { useAnnouncements, useEvents, usePlaces, useTown } from "../lib/queries";
import { CATEGORY_LABEL, fmtDateTime } from "../lib/format";
import { cardHref } from "../components/ConciergeChat";
import { useUI } from "../state/ui";
import { PANE } from "../lib/api";
import { roleOf, useSession } from "../lib/session";
import { greeting, HomeKpis, NeedsAttention, StartDemoLink, WeatherNow } from "../components/HomeConsole";

function HeroSearch() {
  const t = useT();
  const [q, setQ] = useState("");
  const search = useMutation({
    mutationFn: (query: string) => api<{ results: Citation[] }>("/api/v1/search", { json: { town_id: TOWN, query, limit: 8 } }),
  });
  return (
    <div className="relative">
      <form role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) search.mutate(q.trim()); }}
        className="flex items-center gap-2 rounded-full border-2 border-forest/15 bg-paper p-1.5 pl-5 shadow-[var(--shadow-lift)] focus-within:border-forest">
        <Search className="h-6 w-6 shrink-0 text-forest" aria-hidden />
        <label htmlFor="hero-search" className="sr-only">{t("What are you looking for today?")}</label>
        <input id="hero-search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={200}
          placeholder={t("What are you looking for today?")} className="min-w-0 flex-1 bg-transparent py-2.5 text-lg outline-none placeholder:text-ink-muted/80" />
        <Button type="submit" size="lg" className="shrink-0">{t("Search")}</Button>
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
                <Link to={cardHref(r)} className="block rounded-xl px-3 py-2 hover:bg-forest-50">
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

function LandmarkCard({ place, nearby, canSeeTickets, onClose }: { place: Place; nearby: number; canSeeTickets: boolean; onClose: () => void }) {
  return (
    <div className="anim-in absolute bottom-20 right-4 z-10 w-[min(360px,calc(100%-2rem))] overflow-hidden rounded-2xl bg-paper shadow-[var(--shadow-lift)]" role="dialog" aria-label={place.name} data-testid="landmark-card">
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
        {place.hours?.osm_opening_hours && <p className="mt-1 flex items-center gap-1 font-mono text-xs"><Clock className="h-3.5 w-3.5 text-lake" aria-hidden />{place.hours.osm_opening_hours}</p>}
        <p className="mt-2 line-clamp-3 text-sm text-ink-muted">{place.description}</p>
        {canSeeTickets && <p className="mt-2 text-sm font-semibold">{nearby === 0 ? "No open requests within 300 m" : `${nearby} open request${nearby === 1 ? "" : "s"} within 300 m`} <span className="font-normal text-ink-muted">(of those you can see)</span></p>}
        <SourceNote source={place.source} compact />
        <Link to={`/explore?place=${place.id}`} className="mt-3 inline-flex items-center gap-1 font-semibold text-forest underline">Open in Explore <ArrowRight className="h-4 w-4" aria-hidden /></Link>
      </div>
    </div>
  );
}

gsap.registerPlugin(ScrollTrigger);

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

/** One block of the scroll narrative. Inactive blocks are inert so only the visible one takes focus and clicks. */
function Stop({ active, scrolly, children, className }: { active: boolean; scrolly: boolean; children: ReactNode; className?: string }) {
  if (!scrolly) return <div className={clsx("cv-reveal", className)}>{children}</div>;
  return (
    <div inert={!active} aria-hidden={!active}
      className={clsx("absolute inset-y-0 left-0 flex w-full max-w-[640px] flex-col justify-center px-4 transition-all duration-700 ease-out lg:px-8",
        active ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-8 opacity-0", className)}>
      {children}
    </div>
  );
}

const near = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * 110540, (a.lon - b.lon) * 80700);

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
  const [issueSel, setIssueSel] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const all = useMemo(() => (places.data?.items ?? []).filter((p) => p.location), [places.data]);
  const landmarks = useMemo(() => all.filter((p) => p.landmark), [all]);
  const sel = all.find((p) => p.id === selected) ?? null;
  const dc = town.data?.demo_calendar;
  const session = useSession();
  const role = roleOf(session.data);
  const staff = role === "staff" || role === "admin";
  const firstName = session.data?.user?.display_name.split(" ")[0];
  const demoDate = dc ? new Date(dc.today + "T12:00:00").toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : null;

  // Tickets on the town are the ones this role may see: a resident's own requests, or the staff queue.
  const mine = useQuery({ queryKey: ["me", "issues"], enabled: role === "resident", queryFn: ({ signal }) => api<{ items: Issue[] }>("/api/v1/me/issues", { signal }) });
  const queue = useQuery({ queryKey: ["admin", "issues"], enabled: staff, queryFn: ({ signal }) => api<{ items: Issue[] }>(`/api/v1/admin/issues?town_id=${TOWN}`, { signal }) });
  const tickets = useMemo(() => ((staff ? queue.data?.items : mine.data?.items) ?? []).filter((i) => !["closed"].includes(i.status)), [staff, queue.data, mine.data]);
  const townIssues: TownIssue[] = useMemo(() => tickets.map((i) => ({ id: i.id, lat: i.location.lat, lon: i.location.lon, status: i.status, label: i.public_ref })), [tickets]);
  const townPlaces: TownPlace[] = useMemo(() => all.map((p) => ({ id: p.id, name: p.name, lat: p.location!.lat, lon: p.location!.lon, landmark: p.landmark, category: p.category })), [all]);
  const issue = tickets.find((i) => i.id === issueSel) ?? null;

  // The flight visits real places inside the modelled extent: the village core, the river side, and the civic buildings.
  // (The farmers' market sits south of the basemap, so it is not a stop.)
  const find = (re: RegExp, cat?: string) => landmarks.find((p) => re.test(p.name)) ?? all.find((p) => re.test(p.name)) ?? (cat ? all.find((p) => p.category === cat) : undefined);
  const market = useMemo(() => find(/church|playhouse|theatre|village/i, "arts_culture"), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const river = useMemo(() => find(/mill race|river|dam|trail/i, "parks"), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const civic = useMemo(() => find(/library|fire|township|community cent/i, "public_services"), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const stops: TownStop[] = useMemo(() => {
    const c = town.data?.center ?? [-80.5536, 43.5392];
    const at = (p: Place | undefined) => ({ lon: p?.location?.lon ?? c[0], lat: p?.location?.lat ?? c[1] });
    return [
      { lon: c[0], lat: c[1], dist: 190, az: 0.55, pitch: 0.7 },
      { ...at(market), dist: 82, az: -0.5, pitch: 0.55 },
      { ...at(river), dist: 120, az: 1.35, pitch: 0.62 },
      { ...at(civic), dist: 58, az: 2.5, pitch: 0.46 },
    ];
  }, [town.data, market, river, civic]);

  const wide = useMedia("(min-width: 1024px)");
  const tablet = useMedia("(min-width: 768px)");
  const scrolly = wide && !reduceMotion && !PANE;
  const wrap = useRef<HTMLDivElement>(null);
  const diorama = useRef<DioramaHandle>(null);
  const [headerH, setHeaderH] = useState(72);
  useEffect(() => {
    const h = document.querySelector("header");
    if (h) setHeaderH(h.getBoundingClientRect().height);
  }, []);
  // Scroll is the camera: page position flies the model between the four stops.
  useEffect(() => {
    if (!scrolly || !wrap.current) { diorama.current?.setProgress(0); setStep(0); return; }
    const st = ScrollTrigger.create({
      trigger: wrap.current, start: "top top", end: "bottom bottom", scrub: 0.4,
      onUpdate: (self) => { diorama.current?.setProgress(self.progress); setStep(Math.min(3, Math.round(self.progress * 3))); },
    });
    return () => st.kill();
  }, [scrolly]);
  const goStop = (i: number) => {
    const el = wrap.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + ((el.offsetHeight - window.innerHeight) * i) / 3, behavior: "smooth" });
  };

  const onPick = (p: TownPick) => {
    setSelected(p?.kind === "place" ? p.id : null);
    setIssueSel(p?.kind === "issue" ? p.id : null);
  };
  const focusTarget = sel?.location ? { id: sel.id, lon: sel.location.lon, lat: sel.location.lat } : issue ? { id: issue.id, lon: issue.location.lon, lat: issue.location.lat } : null;
  const nearby = sel?.location ? tickets.filter((i) => near(i.location, sel.location!) < 300).length : 0;
  const weekendEvents = [...(today.data?.items ?? []), ...(weekend.data?.items ?? [])].filter((e, i, arr) => arr.findIndex((x) => x.id === e.id) === i).slice(0, 4);

  const mapFallback = (
    <TownMap variant="hero" threeD places={landmarks} showLabels selectedId={selected} onSelect={setSelected} className="absolute inset-0 h-full w-full"
      ariaLabel="Interactive miniature map of St. Jacobs. Landmarks are buttons; the same places are listed below." />
  );
  const stage = (tablet || scrolly) && (
    <TownDiorama ref={diorama} places={townPlaces} issues={townIssues} stops={stops} selected={focusTarget} onPick={onPick} reduced={reduceMotion} shift={scrolly ? 0.17 : 0}
      fallback={mapFallback} className={scrolly ? "absolute inset-0" : "relative h-[min(520px,60vh)] min-h-[380px] rounded-[2rem] border border-line shadow-[var(--shadow-lift)]"} />
  );
  const card = sel ? <LandmarkCard place={sel} nearby={nearby} canSeeTickets={role !== "visitor"} onClose={() => setSelected(null)} />
    : issue ? (
      <div className="anim-in absolute bottom-20 right-4 z-10 w-[min(340px,calc(100%-2rem))] rounded-2xl bg-paper p-4 shadow-[var(--shadow-lift)]" role="dialog" aria-label={`Request ${issue.public_ref}`}>
        <div className="flex items-start justify-between gap-2">
          <p className="font-mono text-sm font-bold">{issue.public_ref}</p>
          <button type="button" onClick={() => setIssueSel(null)} className="rounded-full p-1 hover:bg-sand" aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
        </div>
        <p className="mt-1 line-clamp-2">{issue.description}</p>
        <p className="mt-1 text-sm text-ink-muted">{issue.status_label}{issue.assigned_staff ? ` · ${issue.assigned_staff.display_name}` : ""}</p>
        <Link to={staff ? `/admin?tab=queue&issue=${issue.id}` : `/requests/${issue.id}`} className="mt-2 inline-flex items-center gap-1 font-semibold text-forest underline">Open request <ArrowRight className="h-4 w-4" aria-hidden /></Link>
      </div>
    ) : null;

  const s0 = (
    <>
      <p className="mb-3 text-xs font-bold uppercase tracking-[0.22em] text-gold-700">St. Jacobs · Township of Woolwich, Ontario</p>
      <h1 className="cv-display text-5xl text-forest sm:text-6xl xl:text-7xl" data-testid="greeting">
        {(firstName ? `${greeting()}, ${firstName}.` : t("Your town, one place.")).split(/(?<=,) | (?=one )/).map((line, i) => (
          <span key={i} className="cv-kin"><span style={{ animationDelay: `${i * 0.12}s` }}>{line} </span></span>
        ))}
      </h1>
      <p className="mt-4 max-w-xl text-lg text-slate/80">
        {staff ? "Here is what needs attention in the demo workspace today."
          : "Find places, services and events, report a problem in under a minute, and follow it until it is fixed."}
        {demoDate && <span className="mt-1 block text-sm text-ink-muted">Demo calendar: <strong>{demoDate}</strong> (fixed so the demo repeats). Weather is live, now.</span>}
      </p>
      <div className="mt-5"><HeroSearch /></div>
      <div className="mt-4 flex flex-wrap gap-2">
        {!PANE && <StartDemoLink className="cv-magnetic w-full sm:w-auto" />}
        {staff
          ? <Button size="lg" variant="secondary" onClick={() => nav("/admin")}>Open staff console</Button>
          : <Button size="lg" onClick={() => nav("/report")}><TriangleAlert className="h-5 w-5" aria-hidden /> {t("Report an issue")}</Button>}
      </div>
    </>
  );
  const s1 = (
    <>
      <p className="cv-eyebrow">Stop 2 · {market ? market.name.replace(/ \(.*\)$/, "") : "The village"}</p>
      <h2 className="cv-display mt-2 text-4xl text-forest sm:text-5xl">What&apos;s on in&nbsp;town</h2>
      <ul className="mt-5 space-y-2">
        {weekendEvents.map((e) => (
          <li key={e.id}>
            <Link to={`/events/${e.id}`} className="group flex items-center gap-4 rounded-2xl border border-line bg-paper/95 p-3.5 shadow-[var(--shadow-soft)] hover:border-forest">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-gold-50 text-center font-display leading-none text-gold-700">
                <span><span className="block text-2xl font-semibold">{new Date(e.start_at).toLocaleDateString("en-CA", { day: "numeric", timeZone: e.timezone })}</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider">{new Date(e.start_at).toLocaleDateString("en-CA", { month: "short", timeZone: e.timezone })}</span></span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold group-hover:underline">{e.title}</span>
                <span className="block truncate text-sm text-ink-muted">{fmtDateTime(e.start_at)}{e.venue ? ` · ${e.venue.name}` : ""}</span>
              </span>
              {e.is_sample ? <Badge tone="sample">Sample</Badge> : <Badge tone="verified">Township</Badge>}
            </Link>
          </li>
        ))}
        {weekendEvents.length === 0 && <li className="rounded-2xl border border-line bg-paper/95 p-4 text-ink-muted">No events listed for the demo weekend.</li>}
      </ul>
      <div className="mt-4"><Button variant="secondary" onClick={() => nav("/events")}><CalendarDays className="h-5 w-5" aria-hidden /> All events</Button></div>
    </>
  );
  const s2 = (
    <>
      <p className="cv-eyebrow">Stop 3 · {river ? river.name.replace(/ \(.*\)$/, "") : "Roads and the river"}</p>
      <h2 className="cv-display mt-2 text-4xl text-forest sm:text-5xl">{staff ? "What needs you today" : "See it. Report it. Follow it."}</h2>
      <p className="mt-3 max-w-lg text-lg text-slate/80">
        {staff ? "Every marker on the model is a request in the queue." : "A pothole, a dark street light, a blocked trail. It takes under a minute, and you can watch it move to fixed."}
        {role !== "visitor" && <span className="mt-1 block font-mono text-sm text-ink-muted"><CountUp value={townIssues.length} /> {staff ? "requests on the town" : "of your requests on the town"}</span>}
      </p>
      <div className="mt-4 max-h-[38vh] overflow-y-auto rounded-2xl"><NeedsAttention role={role} /></div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="lg" onClick={() => nav("/report")}><TriangleAlert className="h-5 w-5" aria-hidden /> {t("Report an issue")}</Button>
        <Button size="lg" variant="secondary" onClick={() => nav("/explore")}><Compass className="h-5 w-5" aria-hidden /> {t("Explore town")}</Button>
      </div>
    </>
  );
  const s3 = (
    <div className="dark-ui rounded-[2rem] border border-night-line bg-night/95 p-6 text-white shadow-[var(--shadow-lift)] lg:p-8">
      <p className="text-xs font-bold uppercase tracking-[0.22em] text-gold">Stop 4 · {civic ? civic.name.replace(/ \(.*\)$/, "") : "Town hall"} · after hours</p>
      <h2 className="cv-display mt-2 text-4xl sm:text-5xl">The same town, from the staff&nbsp;desk</h2>
      <p className="mt-3 text-lg text-white/75">When a resident reports, the queue reacts in the same second: a pin lands on the map, the count ticks, the row slides in. No refresh.</p>
      <div className="mt-5 flex flex-wrap gap-2">
        {staff ? <Button size="lg" variant="gold" onClick={() => nav("/admin")}>Open staff console <ArrowRight className="h-5 w-5" aria-hidden /></Button>
          : <a href="#roles" className="inline-flex items-center gap-2 rounded-full bg-gold px-6 py-3.5 text-lg font-semibold text-slate hover:brightness-95">Choose a sample role <ArrowRight className="h-5 w-5" aria-hidden /></a>}
        {!PANE && <Link to="/live-demo" className="inline-flex items-center gap-2 rounded-full border border-night-line px-6 py-3.5 text-lg font-semibold hover:bg-night-3">Watch both sides live</Link>}
      </div>
    </div>
  );
  const chips = (
    <ul className="flex gap-2 overflow-x-auto pb-1 no-scrollbar" aria-label="Landmarks">
      {landmarks.map((p) => (
        <li key={p.id} className="shrink-0">
          <button type="button" aria-pressed={selected === p.id}
            onClick={() => (tablet ? (setIssueSel(null), setSelected(p.id)) : nav(`/explore?place=${p.id}`))}
            className={clsx("rounded-full border px-3.5 py-1.5 text-sm font-semibold shadow-[var(--shadow-soft)]", selected === p.id ? "border-forest bg-forest text-white" : "border-line bg-paper/95 hover:bg-sand")}>
            {p.name.replace(/ \(.*\)$/, "")}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      {scrolly ? (
        <section ref={wrap} className="relative" style={{ height: "420vh" }} aria-label="St. Jacobs, a flight over the town">
          <div className="sticky overflow-hidden" style={{ top: headerH, height: `calc(100vh - ${headerH}px)` }}>
            {stage}
            <div className="pointer-events-none absolute inset-y-0 left-0 w-[62%] bg-gradient-to-r from-cream via-cream/85 to-transparent" aria-hidden />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-cream to-transparent" aria-hidden />
            <div className="relative mx-auto h-full max-w-[1480px]">
              <Stop active={step === 0} scrolly>{s0}</Stop>
              <Stop active={step === 1} scrolly>{s1}</Stop>
              <Stop active={step === 2} scrolly>{s2}</Stop>
              <Stop active={step === 3} scrolly>{s3}</Stop>
              <nav className="absolute right-4 top-1/2 z-10 flex -translate-y-1/2 flex-col gap-2 lg:right-8" aria-label="Flight stops">
                {["The town", "Events", "Report", "Staff desk"].map((l, i) => (
                  <button key={l} type="button" onClick={() => goStop(i)} aria-current={step === i ? "step" : undefined} aria-label={`Fly to stop ${i + 1}: ${l}`} title={l}
                    className={clsx("h-3 w-3 rounded-full border-2 border-forest transition-all", step === i ? "scale-125 bg-forest" : "bg-paper/80 hover:bg-gold")} />
                ))}
              </nav>
              <div className="absolute bottom-4 left-4 right-[21rem] z-10 lg:left-8">{chips}</div>
              {step === 0 && <p className="cv-scrollhint absolute bottom-16 left-4 z-10 text-xs font-bold uppercase tracking-[0.22em] text-forest lg:left-8">Scroll to fly over town ↓</p>}
              {card}
            </div>
          </div>
        </section>
      ) : (
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(242,179,107,0.22),transparent_55%)]" aria-hidden />
          <div className="relative mx-auto max-w-[1480px] space-y-10 px-4 pb-10 pt-6 lg:px-8">
            <Stop active scrolly={false}>{s0}</Stop>
            <div>
              {tablet ? <div className="relative">{stage}{card}</div> : (
                <figure className="overflow-hidden rounded-[1.5rem] border border-line">
                  <img src="/photos/st-jacobs-aerial-sm.webp" alt="Aerial photo of St. Jacobs in autumn" className="h-48 w-full object-cover" />
                  <figcaption className="bg-paper px-3 py-1.5 text-xs text-ink-muted">Aerial view of St. Jacobs · Saskia2586, CC BY-SA 3.0 (Wikimedia Commons)</figcaption>
                </figure>
              )}
              <div className="mt-4">{chips}</div>
            </div>
            <Stop active scrolly={false}>{s1}</Stop>
            <Stop active scrolly={false}>{s2}</Stop>
            <Stop active scrolly={false}>{s3}</Stop>
          </div>
        </section>
      )}

      <section className="relative mx-auto max-w-[1480px] px-4 py-8 lg:px-8" aria-label="Key figures">
        <p className="cv-eyebrow mb-3">The town in numbers · model built from OpenStreetMap; building heights are illustrative unless amber (mapped OSM height)</p>
        <HomeKpis role={role} />
      </section>

      <section aria-labelledby="today-title" className="border-y border-line bg-paper/70">
        <div className="mx-auto max-w-[1480px] px-4 py-6 lg:px-8">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="today-title" className="text-2xl font-semibold text-forest">{t("Today in Town")}</h2>
            {demoDate && <p className="text-sm text-ink-muted">Events use the demo calendar date: <strong>{demoDate}</strong>. Weather is real and current.</p>}
          </div>
          {/* A wrapping grid, not a hidden-scrollbar strip: async inserts used to make scroll-snap jump to the last card. */}
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <WeatherNow />
            {(ann.data?.items ?? []).map((a) => (
              <li key={a.id} className="rounded-2xl border border-line bg-cream p-4">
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
              <li key={e.id + "t"} className="rounded-2xl border border-line bg-cream p-4">
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-lake" aria-hidden />
                  {e.is_sample ? <Badge tone="sample">Sample event</Badge> : <Badge tone="verified">Township listing</Badge>}
                  {e.event_status !== "scheduled" && <Badge tone="alert">{e.event_status}</Badge>}
                </div>
                <Link to={`/events/${e.id}`} className="mt-2 block font-bold hover:underline">{e.title}</Link>
                <p className="text-sm text-ink-muted">{fmtDateTime(e.start_at)}{e.venue ? ` · ${e.venue.name}` : ""}</p>
              </li>
            ))}
            <li className="rounded-2xl border border-line bg-cream p-4">
              <div className="flex items-center gap-2"><Library className="h-4 w-4 text-lake" aria-hidden /><Badge tone="verified">Library</Badge></div>
              <p className="mt-2 font-bold">St. Jacobs Library</p>
              <p className="text-sm text-ink-muted">29 Queensway Dr · 519-664-3443.</p>
              <p className="mt-1 text-sm"><a className="font-semibold text-forest underline" href="https://www.rwlibrary.ca/" target="_blank" rel="noopener noreferrer">Branch hours (Region of Waterloo Library)</a> · <Link className="font-semibold text-forest underline" to="/explore?cat=library">On the map</Link></p>
            </li>
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-[1480px] px-4 pt-12 lg:px-8" aria-label="Sample roles">
        <div id="roles" className="scroll-mt-28 rounded-[2rem] border border-line bg-paper p-6 shadow-[var(--shadow-soft)] lg:p-8">
          <DemoLogin redirect={{ staff: "/admin", admin: "/admin" }} />
        </div>
      </section>

      <section className="mx-auto max-w-[1480px] px-4 pt-14 lg:px-8" aria-labelledby="svc-title">
        <div className="flex items-end justify-between">
          <h2 id="svc-title" className="text-3xl font-semibold text-forest">Popular services</h2>
          <Link to="/services" className="font-semibold text-forest underline">All services</Link>
        </div>
        <ul className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          {SERVICE_TILES.map(({ cat, icon: Icon, label }) => (
            <li key={cat}>
              <Link to={`/services?category=${cat}`} className="flex h-full items-center gap-3 rounded-2xl border border-line bg-paper p-4 font-bold hover:border-forest hover:bg-forest-50">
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
                  <p className="font-display text-lg text-forest">{p.name}</p>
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
