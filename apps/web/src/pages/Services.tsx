import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Accessibility, ArrowLeft, ExternalLink, FileText, Library, Phone, Printer, Recycle, Route, Search, Share2, Trees, Users } from "lucide-react";
import { api, type Service } from "../lib/api";
import { useServices } from "../lib/queries";
import { CATEGORY_LABEL, fmtDate } from "../lib/format";
import { Badge, Button, Empty, ErrorState, Notice, PageHeader, SourceNote, Spinner } from "../components/ui";
import { useUI } from "../state/ui";

const CATS = [
  { cat: "waste", icon: Recycle, desc: "Collection days, green bin, yard waste" },
  { cat: "roads", icon: Route, desc: "Potholes, street lights, snow & parking" },
  { cat: "permits", icon: FileText, desc: "Building, roadway and dog licences" },
  { cat: "community_support", icon: Users, desc: "By-law, snow help, getting around" },
  { cat: "library", icon: Library, desc: "St. Jacobs branch" },
  { cat: "recreation", icon: Trees, desc: "Parks, trails, dog park" },
  { cat: "accessibility", icon: Accessibility, desc: "AODA, PAL card, alternate formats" },
  { cat: "town_contacts", icon: Phone, desc: "Office hours, police, fire" },
];

export default function Services() {
  const [sp, setSp] = useSearchParams();
  const category = sp.get("category") ?? undefined;
  const q = sp.get("q") ?? undefined;
  const [text, setText] = useState(q ?? "");
  const services = useServices(q, category);
  const locale = useUI((s) => s.locale);

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-10 lg:px-8">
      <PageHeader eyebrow="Civic services" title="Find a service">
        Plain-language summaries of official Township of Woolwich and Region of Waterloo services, each linked to the official page. The official page always wins.
      </PageHeader>
      {locale === "fr" && <div className="mb-4"><Notice>Le texte des services est disponible en anglais seulement; le texte officiel prévaut.</Notice></div>}
      <form role="search" className="mb-8 flex max-w-2xl gap-2" onSubmit={(e) => { e.preventDefault(); const n = new URLSearchParams(); if (text.trim()) n.set("q", text.trim()); setSp(n); }}>
        <label htmlFor="svc-q" className="sr-only">Describe what you need</label>
        <input id="svc-q" value={text} onChange={(e) => setText(e.target.value)} maxLength={200}
          placeholder='Describe what you need, e.g. "my garbage was not picked up"' className="min-w-0 flex-1 rounded-full border border-line bg-paper px-5 py-3 text-lg" />
        <Button size="lg" type="submit"><Search className="h-5 w-5" aria-hidden /> Search</Button>
      </form>

      {!q && (
        <ul className="mb-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Service categories">
          {CATS.map(({ cat, icon: Icon, desc }) => (
            <li key={cat}>
              <button type="button" aria-pressed={category === cat}
                onClick={() => setSp(category === cat ? {} : { category: cat })}
                className={clsx("flex h-full w-full flex-col items-start gap-3 rounded-[var(--radius-card)] border p-5 text-left transition-colors",
                  category === cat ? "border-forest bg-forest text-white" : "border-line bg-paper hover:border-forest hover:bg-forest-50")}>
                <span className={clsx("grid h-12 w-12 place-items-center rounded-2xl", category === cat ? "bg-white/15" : "bg-forest-50 text-forest")}><Icon className="h-6 w-6" aria-hidden /></span>
                <span className="text-lg font-bold">{CATEGORY_LABEL[cat]}</span>
                <span className={clsx("text-sm", category === cat ? "text-white/85" : "text-ink-muted")}>{desc}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {(q || category) && (
        <div className="mb-4 flex items-center gap-2">
          <p className="font-semibold">{q ? <>Results for “{q}”</> : CATEGORY_LABEL[category!]}</p>
          <Button size="sm" variant="ghost" onClick={() => { setSp({}); setText(""); }}>Show all</Button>
        </div>
      )}
      {services.isLoading && <Spinner />}
      {services.isError && <ErrorState message="Could not load services." onRetry={() => services.refetch()} />}
      {services.data?.items.length === 0 && (
        <Empty>No published service matches. Contact the Township of Woolwich at 519-669-6000 or visit <a className="underline" href="https://www.woolwich.ca/" target="_blank" rel="noopener noreferrer">woolwich.ca</a>.</Empty>
      )}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
        {services.data?.items.map((s) => (
          <li key={s.id}>
            <Link to={`/services/${s.id}`} className="block h-full rounded-[var(--radius-card)] border border-line bg-paper p-5 shadow-[var(--shadow-soft)] hover:border-forest">
              <p className="text-xs font-bold uppercase tracking-wide text-lake-700">{CATEGORY_LABEL[s.category]}</p>
              <h2 className="mt-1 text-xl font-semibold text-forest">{s.title}</h2>
              <p className="mt-2 text-ink-muted">{s.summary}</p>
              <SourceNote source={s.source} compact />
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-ink-muted">Public services only - no paid placement or business promotion in this list.</p>
    </div>
  );
}

export function ServiceDetail() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["service", id], queryFn: ({ signal }) => api<Service>(`/api/v1/services/${id}`, { signal }) });
  const [copied, setCopied] = useState(false);
  if (q.isLoading) return <div className="mx-auto max-w-3xl px-4 py-10"><Spinner /></div>;
  if (q.isError || !q.data) return <div className="mx-auto max-w-3xl px-4 py-10"><ErrorState message="Service not found." /></div>;
  const s = q.data;
  const b = s.body!;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link to="/services" className="no-print mb-6 inline-flex items-center gap-1 font-semibold text-forest"><ArrowLeft className="h-4 w-4" aria-hidden /> All services</Link>
      <p className="text-sm font-bold uppercase tracking-[0.18em] text-lake-700">{CATEGORY_LABEL[s.category]}</p>
      <h1 className="mt-1 text-4xl font-semibold text-forest">{s.title}</h1>
      <p className="mt-4 text-xl">{s.summary}</p>
      <div className="no-print mt-5 flex flex-wrap gap-2">
        {s.official_url && (
          <a href={s.official_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-full bg-forest px-5 py-2.5 font-semibold text-white">
            Official page <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        )}
        <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" aria-hidden /> Print</Button>
        <Button variant="secondary" onClick={() => { navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true)); }}>
          <Share2 className="h-4 w-4" aria-hidden /> {copied ? "Link copied" : "Copy link"}
        </Button>
      </div>

      <div className="mt-8 space-y-3">
        <details open className="rounded-2xl border border-line bg-paper p-5">
          <summary className="cursor-pointer text-xl font-semibold text-forest">How to do it</summary>
          <ol className="mt-3 list-decimal space-y-2 pl-6">{b.steps.map((st, i) => <li key={i}>{st}</li>)}</ol>
        </details>
        {b.contacts.length > 0 && (
          <details open className="rounded-2xl border border-line bg-paper p-5">
            <summary className="cursor-pointer text-xl font-semibold text-forest">Contacts</summary>
            <dl className="mt-3 divide-y divide-line">
              {b.contacts.map((c) => (
                <div key={c.label} className="flex flex-wrap justify-between gap-2 py-2"><dt className="text-ink-muted">{c.label}</dt><dd className="font-bold">{c.value}</dd></div>
              ))}
            </dl>
          </details>
        )}
        <details className="rounded-2xl border border-line bg-paper p-5">
          <summary className="cursor-pointer text-xl font-semibold text-forest">Who it applies to, fees and timing</summary>
          <p className="mt-3">{b.applies_to ?? "See the official page."}</p>
          {b.fees ? (
            <dl className="mt-3 divide-y divide-line">{b.fees.map((f) => <div key={f.label} className="flex justify-between py-2"><dt>{f.label}</dt><dd className="font-bold">{f.value}</dd></div>)}</dl>
          ) : <p className="mt-2 text-sm text-ink-muted">Fees and processing times are not listed here because we could not confirm them from an official source.</p>}
        </details>
      </div>
      <div className="mt-6 rounded-2xl bg-sand/60 p-4">
        <p className="font-bold">Source</p>
        <SourceNote source={s.source} compact />
        {s.related_sources?.map((r) => <SourceNote key={r.key} source={r} compact />)}
        <p className="mt-2 text-xs text-ink-muted">Summary last updated {fmtDate(s.updated_at)}. This summary is not legal advice; the official page prevails.</p>
      </div>
      <div className="mt-6"><Badge tone="neutral">Content in English (official wording)</Badge></div>
    </div>
  );
}
