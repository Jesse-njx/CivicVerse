import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import clsx from "clsx";
import { Clock, ExternalLink, Layers, List, LocateFixed, Map as MapIcon, MapPin, Phone, Search, X } from "lucide-react";
import TownMap from "../components/TownMap";
import { Badge, Button, ErrorState, SourceNote, Spinner } from "../components/ui";
import { usePlaces } from "../lib/queries";
import { CATEGORY_LABEL } from "../lib/format";
import type { Place } from "../lib/api";
import { useUI } from "../state/ui";
import { useT } from "../lib/i18n";

const CHIPS = ["community", "library", "parks", "food_shops", "public_services", "transit", "accessibility"];
const TOWN_CENTRE = { lat: 43.5392, lon: -80.5536 };

function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371008.8, toR = (d: number) => (d * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function PlaceDetail({ p, origin, onClose }: { p: Place; origin: { lat: number; lon: number } | null; onClose: () => void }) {
  const dist = origin && p.location ? haversine(origin, p.location) : null;
  return (
    <article className="anim-in overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper shadow-[var(--shadow-lift)]" aria-labelledby="pd-title">
      {p.photo && (
        <figure className="relative">
          <img src={p.photo.small} alt={`Photo: ${p.name}`} className="h-48 w-full object-cover" />
          <figcaption className="absolute bottom-0 right-0 bg-black/55 px-2 py-0.5 text-[11px] text-white">
            {p.photo.author} · <a className="underline" href={p.photo.source_page} target="_blank" rel="noopener noreferrer">{p.photo.license}</a>
          </figcaption>
        </figure>
      )}
      <div className="p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-lake-700">{CATEGORY_LABEL[p.category] ?? p.category}</p>
            <h2 id="pd-title" className="text-2xl font-semibold text-forest">{p.name}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 hover:bg-sand" aria-label="Close details"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        <p className="mt-2">{p.description}</p>
        <dl className="mt-3 space-y-1.5 text-[0.95rem]">
          {p.address && <div className="flex gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-lake" aria-hidden /><dd>{p.address}</dd></div>}
          {p.phone && <div className="flex gap-2"><Phone className="mt-0.5 h-4 w-4 shrink-0 text-lake" aria-hidden /><dd>{p.phone}</dd></div>}
          {p.hours && (
            <div className="flex gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-lake" aria-hidden />
              <dd><code className="text-sm">{p.hours.osm_opening_hours}</code><span className="block text-xs text-ink-muted">Hours from {p.hours.source}. Confirm with the business.</span></dd></div>
          )}
          {!p.hours && (
            <div className="text-sm text-ink-muted">
              Opening hours are not recorded in OpenStreetMap{p.phone ? <> - call <a className="underline" href={`tel:${p.phone.replace(/[^0-9+]/g, "")}`}>{p.phone}</a></> : p.website ? <> - see <a className="underline" href={p.website} target="_blank" rel="noopener noreferrer">their website</a></> : " and no verified source lists them"}.
            </div>
          )}
          {p.accessibility?.wheelchair && <div className="text-sm"><Badge tone="community">Wheelchair: {p.accessibility.wheelchair}</Badge> <span className="text-xs text-ink-muted">per {p.accessibility.source}</span></div>}
          {dist !== null && <div className="text-sm text-ink-muted">About {dist < 1000 ? `${Math.round(dist / 10) * 10} m` : `${(dist / 1000).toFixed(1)} km`} in a straight line (not a walking time).</div>}
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          {p.website && <a href={p.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-line px-4 py-2 font-semibold hover:bg-sand">Website <ExternalLink className="h-4 w-4" aria-hidden /></a>}
          {p.location && (
            <a href={`https://www.openstreetmap.org/directions?to=${p.location.lat}%2C${p.location.lon}`} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-line px-4 py-2 font-semibold hover:bg-sand">Directions (OpenStreetMap) <ExternalLink className="h-4 w-4" aria-hidden /></a>
          )}
          <Link to={`/report?lat=${p.location?.lat ?? ""}&lon=${p.location?.lon ?? ""}`} className="inline-flex items-center gap-1 rounded-full bg-gold px-4 py-2 font-semibold text-slate">Report a problem here</Link>
        </div>
        <SourceNote source={p.source} />
      </div>
    </article>
  );
}

export default function Explore() {
  const t = useT();
  const [sp, setSp] = useSearchParams();
  const highlightParam = sp.get("highlight");
  const storeHighlight = useUI((s) => s.highlightIds);
  const setHighlight = useUI((s) => s.setHighlight);
  const highlightIds = useMemo(() => (highlightParam ? highlightParam.split(",") : storeHighlight), [highlightParam, storeHighlight]);
  const [cats, setCats] = useState<string[]>(sp.get("cat") ? [sp.get("cat")!] : []);
  const [q, setQ] = useState("");
  const [submittedQ, setSubmittedQ] = useState("");
  const [view, setView] = useState<"map" | "list">("map");
  const [threeD, setThreeD] = useState(false);
  const [basemap, setBasemap] = useState<"local" | "osm">("local");
  const [origin, setOrigin] = useState<{ lat: number; lon: number } | null>(null);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const selectedId = sp.get("place");
  const places = usePlaces({ categories: cats.join(",") || undefined, q: submittedQ || undefined });
  const all = usePlaces({});

  const items = useMemo(() => {
    let list = places.data?.items ?? [];
    if (origin) list = [...list].sort((a, b) => (a.location ? haversine(origin, a.location) : 1e9) - (b.location ? haversine(origin, b.location) : 1e9));
    return list;
  }, [places.data, origin]);
  const selected = (all.data?.items ?? []).find((p) => p.id === selectedId) ?? null;
  const mapPlaces = useMemo(() => {
    const extra = (all.data?.items ?? []).filter((p) => (highlightIds.includes(p.id) || p.id === selectedId) && !items.some((i) => i.id === p.id));
    return [...items, ...extra];
  }, [items, all.data, highlightIds, selectedId]);

  useEffect(() => () => { setHighlight([]); }, [setHighlight]);

  const select = (id: string | null) => {
    const next = new URLSearchParams(sp);
    if (id) next.set("place", id);
    else next.delete("place");
    setSp(next, { replace: true });
  };
  const toggleCat = (c: string) => setCats((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));
  const locate = () => {
    if (!navigator.geolocation) {
      setGeoMsg("Location is not available in this browser. Sorting from the village centre.");
      setOrigin(TOWN_CENTRE);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => { setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude }); setGeoMsg("Sorted by straight-line distance from your location (used once, not stored)."); },
      () => { setOrigin(TOWN_CENTRE); setGeoMsg("Location not shared - sorting from the village centre instead."); },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 },
    );
  };

  return (
    <div className="mx-auto max-w-[1680px] px-4 py-6 lg:px-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-4xl font-semibold text-forest">Explore St. Jacobs</h1>
          <p className="text-ink-muted">{(all.data?.items.length ?? 0)} public places and local businesses. Every map pin is also in the list.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="View" className="flex rounded-full border border-line bg-paper p-1">
            <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")} className={clsx("inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold", view === "map" && "bg-forest text-white")}><MapIcon className="h-4 w-4" aria-hidden />{t("Map view")}</button>
            <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} className={clsx("inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold", view === "list" && "bg-forest text-white")}><List className="h-4 w-4" aria-hidden />{t("List view")}</button>
          </div>
          {view === "map" && (
            <>
              <Button size="sm" variant="secondary" aria-pressed={threeD} onClick={() => setThreeD((v) => !v)}>{threeD ? "3D town view: on" : "3D town view: off"}</Button>
              <Button size="sm" variant="secondary" onClick={() => setBasemap((b) => (b === "local" ? "osm" : "local"))}>
                <Layers className="h-4 w-4" aria-hidden />{basemap === "local" ? "Offline town map" : "OpenFreeMap streets"}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[220px_minmax(0,1fr)_380px]">
        <aside aria-label="Filters" className="space-y-4">
          <form role="search" onSubmit={(e) => { e.preventDefault(); setSubmittedQ(q.trim()); }} className="flex gap-1">
            <label htmlFor="ex-q" className="sr-only">Search places</label>
            <input id="ex-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search places" maxLength={120} className="min-w-0 flex-1 rounded-full border border-line bg-paper px-4 py-2" />
            <Button size="sm" type="submit" aria-label="Search"><Search className="h-4 w-4" aria-hidden /></Button>
          </form>
          <fieldset>
            <legend className="mb-2 text-sm font-bold uppercase tracking-wide text-ink-muted">Categories</legend>
            <div className="flex flex-wrap gap-2 lg:flex-col">
              {CHIPS.map((c) => (
                <button key={c} type="button" aria-pressed={cats.includes(c)} onClick={() => toggleCat(c)}
                  className={clsx("rounded-full border px-3.5 py-1.5 text-left text-sm font-semibold", cats.includes(c) ? "border-forest bg-forest text-white" : "border-line bg-paper hover:bg-sand")}>
                  {CATEGORY_LABEL[c]}
                </button>
              ))}
              <Link to="/events" className="rounded-full border border-line bg-paper px-3.5 py-1.5 text-sm font-semibold hover:bg-sand">Events →</Link>
            </div>
          </fieldset>
          {(cats.length > 0 || submittedQ) && <Button size="sm" variant="ghost" onClick={() => { setCats([]); setSubmittedQ(""); setQ(""); }}>Clear filters</Button>}
          <div>
            <Button size="sm" variant="secondary" onClick={locate}><LocateFixed className="h-4 w-4" aria-hidden /> Sort by distance</Button>
            {geoMsg && <p className="mt-2 text-xs text-ink-muted" role="status">{geoMsg}</p>}
          </div>
          {cats.includes("accessibility") && <p className="text-xs text-ink-muted">Accessibility shows only places where OpenStreetMap records wheelchair information. Unknown is not the same as inaccessible.</p>}
          {highlightIds.length > 0 && (
            <div className="rounded-xl bg-gold-50 p-3 text-sm text-gold-700" role="status">
              Highlighted by the concierge: {highlightIds.length} place(s).
              <button type="button" className="ml-1 underline" onClick={() => { setHighlight([]); const n = new URLSearchParams(sp); n.delete("highlight"); setSp(n); }}>Clear</button>
            </div>
          )}
        </aside>

        {view === "map" ? (
          <div className="relative h-[62vh] min-h-[420px] overflow-hidden rounded-[var(--radius-card)] border border-line lg:h-[calc(100vh-15rem)]">
            <TownMap variant="explore" basemap={basemap} threeD={threeD} places={mapPlaces} highlightIds={highlightIds} selectedId={selectedId}
              onSelect={(id) => select(id)} showLabels className="h-full w-full" ariaLabel="Map of St. Jacobs places. Use the list beside it for keyboard access." />
            {threeD && <div className="absolute bottom-8 left-3 rounded-lg bg-paper/95 px-3 py-1.5 text-xs shadow">3D heights are illustrative except gold buildings (mapped OSM height/levels).</div>}
          </div>
        ) : null}

        <section aria-label="Results" className={clsx(view === "list" && "lg:col-span-2")}>
          {selected && <div className="mb-4"><PlaceDetail p={selected} origin={origin} onClose={() => select(null)} /></div>}
          {places.isLoading && <Spinner />}
          {places.isError && <ErrorState message="Could not load places." onRetry={() => places.refetch()} />}
          <p className="mb-2 text-sm text-ink-muted" aria-live="polite">{items.length} results{origin ? " · straight-line distance" : ""}</p>
          <ul className={clsx("space-y-2 overflow-y-auto pr-1", view === "map" && "lg:max-h-[calc(100vh-17rem)]", view === "list" && "grid gap-3 space-y-0 md:grid-cols-2")}>
            {items.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => select(p.id)} aria-current={selectedId === p.id}
                  className={clsx("flex w-full gap-3 rounded-2xl border p-3 text-left transition-colors",
                    selectedId === p.id ? "border-forest bg-forest-50" : highlightIds.includes(p.id) ? "border-gold bg-gold-50" : "border-line bg-paper hover:border-forest")}>
                  {p.photo ? <img src={p.photo.small} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" /> : <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-sand text-forest"><MapPin className="h-6 w-6" aria-hidden /></span>}
                  <span className="min-w-0">
                    <span className="block text-xs font-bold uppercase tracking-wide text-lake-700">{CATEGORY_LABEL[p.category]}</span>
                    <span className="block font-bold leading-snug">{p.name}</span>
                    <span className="block truncate text-sm text-ink-muted">{p.address ?? (p.location ? "Mapped location" : "Not pinned on map")}</span>
                    {origin && p.location && <span className="text-xs text-ink-muted">{Math.round(haversine(origin, p.location))} m straight-line</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
