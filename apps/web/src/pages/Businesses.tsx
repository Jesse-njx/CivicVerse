import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Clock, ExternalLink, MapPin, Store } from "lucide-react";
import { api, TOWN, type Place } from "../lib/api";
import { CATEGORY_LABEL } from "../lib/format";
import { Badge, ErrorState, Notice, PageHeader, Spinner } from "../components/ui";

const CATS = ["food", "shopping", "services"];

export default function Businesses() {
  const [sp] = useSearchParams();
  const focus = sp.get("id");
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const biz = useQuery({
    queryKey: ["businesses"],
    queryFn: ({ signal }) => api<{ items: Place[]; ranking: string; note: string }>(`/api/v1/towns/${TOWN}/businesses`, { signal }),
  });
  const items = useMemo(() => (biz.data?.items ?? []).filter((b) =>
    (!cat || b.business_category === cat) && (!q || b.name.toLowerCase().includes(q.toLowerCase()))), [biz.data, cat, q]);

  return (
    <div className="mx-auto max-w-[1380px] px-4 py-10 lg:px-8">
      <PageHeader eyebrow="Local businesses" title="Shops, food and services">
        A directory built from OpenStreetMap community data for the village. No ratings, bookings or payments, and no paid placement.
      </PageHeader>
      <div className="mb-6"><Notice>{biz.data?.note ?? "Community-mapped data; details may be out of date."} Ranking: {biz.data?.ranking ?? "alphabetical"}.</Notice></div>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={!cat} onClick={() => setCat(null)} className={clsx("rounded-full border px-4 py-2 font-semibold", !cat ? "border-forest bg-forest text-white" : "border-line bg-paper")}>All</button>
        {CATS.map((c) => (
          <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={clsx("rounded-full border px-4 py-2 font-semibold", cat === c ? "border-forest bg-forest text-white" : "border-line bg-paper")}>{CATEGORY_LABEL[c]}</button>
        ))}
        <label htmlFor="biz-q" className="sr-only">Filter by name</label>
        <input id="biz-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name" className="ml-auto rounded-full border border-line bg-paper px-4 py-2" />
      </div>
      {biz.isLoading && <Spinner />}
      {biz.isError && <ErrorState message="Could not load businesses." onRetry={() => biz.refetch()} />}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((b) => (
          <li key={b.id} className={clsx("flex gap-3 rounded-2xl border bg-paper p-4", focus === b.id ? "border-forest ring-2 ring-forest" : "border-line")}>
            {b.photo ? <img src={b.photo.small} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" /> : <span className="grid h-20 w-20 shrink-0 place-items-center rounded-xl bg-sand text-forest"><Store className="h-7 w-7" aria-hidden /></span>}
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wide text-lake-700">{CATEGORY_LABEL[b.business_category ?? ""] ?? b.business_category}</p>
              <p className="font-bold">{b.name}</p>
              <p className="text-sm text-ink-muted">{b.description}</p>
              {b.address && <p className="mt-1 flex items-center gap-1 text-sm"><MapPin className="h-3.5 w-3.5" aria-hidden />{b.address}</p>}
              {b.hours && <p className="mt-1 flex items-center gap-1 text-xs text-ink-muted"><Clock className="h-3.5 w-3.5" aria-hidden /><code>{b.hours.osm_opening_hours}</code> (OSM)</p>}
              {b.accessibility?.wheelchair && <Badge tone="community" className="mt-1">Wheelchair: {b.accessibility.wheelchair} (OSM)</Badge>}
              <div className="mt-2 flex flex-wrap gap-3 text-sm font-semibold">
                {b.location && <Link to={`/explore?place=${b.place_id}`} className="text-forest underline">On map</Link>}
                {b.website && <a href={b.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-forest underline">Website <ExternalLink className="h-3 w-3" aria-hidden /></a>}
                {b.osm_id && <a href={`https://www.openstreetmap.org/${b.osm_id}`} target="_blank" rel="noopener noreferrer" className="text-ink-muted underline">OSM record</a>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-xs text-ink-muted">Business data © OpenStreetMap contributors, ODbL 1.0. Photos: Wikimedia Commons (credited on the place page).</p>
    </div>
  );
}
