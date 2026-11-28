import { useRef } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, Printer } from "lucide-react";
import { api, errorMessage, TOWN } from "../lib/api";
import { fmtDate, fmtDateTime, ISSUE_CATEGORIES, STATUS_LABEL, STATUS_ORDER } from "../lib/format";
import { fmtHours, type Duration } from "../lib/insights";
import { roleOf, useSession } from "../lib/session";
import DemoLogin from "../components/DemoLogin";
import { ErrorState, Spinner } from "../components/ui";

interface Report {
  town: { name: string; slug: string };
  generated_at: string;
  period: { start: string; end: string; days: number };
  status_counts: Record<string, number>;
  by_category: Record<string, { total: number; open: number }>;
  in_period: { new_reports: number; resolved: number };
  durations: { acknowledge: Duration; resolve: Duration };
  open_items: { id: string; public_ref: string; category: string; status: string; status_label: string; priority: string | null; assignee: string | null; created_at: string; age_days: number }[];
  notice: string;
}

const catLabel = (c: string) => ISSUE_CATEGORIES.find((x) => x.value === c)?.label ?? c;

// Inlined into the downloaded file so it prints the same way offline.
const REPORT_CSS = `
body{font-family:Georgia,"Times New Roman",serif;color:#172B36;margin:24px;font-size:13px;line-height:1.45}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px;border-bottom:1px solid #DAD5C6;padding-bottom:3px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ECE8DC;padding:4px 6px;text-align:left;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#4B5D66}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.kpi{border:1px solid #DAD5C6;border-radius:8px;padding:8px}
.kpi b{display:block;font-size:20px}.muted{color:#4B5D66}.notice{background:#FDF2E3;border:1px solid #F2B36B;padding:6px 8px;border-radius:6px;margin:8px 0}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}.mono{font-family:ui-monospace,Menlo,monospace}
@page{size:letter;margin:14mm}`;

export default function CouncilReport() {
  const s = useSession();
  const role = roleOf(s.data);
  const allowed = role === "staff" || role === "admin";
  const q = useQuery({
    queryKey: ["admin", "report"],
    enabled: allowed,
    queryFn: ({ signal }) => api<Report>(`/api/v1/admin/report?town_id=${TOWN}&days=7`, { signal }),
  });
  const ref = useRef<HTMLElement>(null);

  if (s.isLoading) return <div className="mx-auto max-w-4xl px-4 py-10"><Spinner /></div>;
  if (!allowed) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        <h1 className="text-3xl font-semibold text-forest">Weekly council report</h1>
        <p className="mt-2 text-ink-muted">Staff and admin only (the API returns 403 to residents).</p>
        <div className="mt-6 rounded-[2rem] border border-line bg-paper p-6"><DemoLogin only={["staff", "admin"]} title="Sign in with a sample staff role" /></div>
      </div>
    );
  }

  const download = () => {
    if (!ref.current || !q.data) return;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>CivicVerse weekly report ${fmtDate(q.data.generated_at)}</title><style>${REPORT_CSS}</style></head><body>${ref.current.innerHTML}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `civicverse-weekly-report-${q.data.generated_at.slice(0, 10)}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 print:max-w-none print:p-0">
      <div className="no-print mb-5 flex flex-wrap items-center gap-2">
        <Link to="/admin" className="inline-flex items-center gap-1 font-semibold text-forest"><ArrowLeft className="h-4 w-4" aria-hidden /> Staff console</Link>
        <span className="ml-auto" />
        <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-full bg-forest px-4 py-2 font-semibold text-white" disabled={!q.data}>
          <Printer className="h-4 w-4" aria-hidden /> Print or save as PDF
        </button>
        <button type="button" onClick={download} className="inline-flex items-center gap-2 rounded-full border border-line bg-paper px-4 py-2 font-semibold" disabled={!q.data} data-testid="report-download">
          <Download className="h-4 w-4" aria-hidden /> Download (.html)
        </button>
      </div>
      {q.isLoading && <Spinner label="Building the report from the database" />}
      {q.isError && <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />}
      {q.data && (
        <article ref={ref} className="council-report rounded-2xl border border-line bg-paper p-6 print:border-0 print:p-0" data-testid="council-report">
          <ReportBody r={q.data} />
        </article>
      )}
    </div>
  );
}

function Dur({ d, label }: { d: Duration; label: string }) {
  return (
    <div className="kpi rounded-xl border border-line p-3">
      <span className="muted text-xs uppercase tracking-wide text-ink-muted">{label}</span>
      <b className="block font-mono text-xl">{d.median_hours != null ? fmtHours(d.median_hours) : "Not enough data"}</b>
      <span className="muted text-xs text-ink-muted">{d.median_hours != null ? `median of ${d.sample_size} tickets` : `${d.sample_size} of ${d.min_sample} tickets needed`}</span>
    </div>
  );
}

function ReportBody({ r }: { r: Report }) {
  const total = Object.values(r.status_counts).reduce((a, b) => a + b, 0);
  const open = r.open_items.length;
  return (
    <>
      <p className="muted text-xs font-bold uppercase tracking-[0.16em] text-lake-700">CivicVerse · {r.town.name} demo workspace</p>
      <h1 className="text-2xl font-semibold text-forest">Weekly service request report</h1>
      <p className="muted text-sm text-ink-muted">
        Period: {fmtDate(r.period.start)} to {fmtDate(r.period.end)} ({r.period.days} days). Generated {fmtDateTime(r.generated_at)} from the database.
      </p>
      <p className="notice my-3 rounded-lg border border-gold bg-gold-50 px-3 py-2 text-sm text-gold-700">{r.notice}</p>

      <h2 className="mt-5 border-b border-line pb-1 text-lg font-semibold">Summary</h2>
      <div className="grid mt-2 grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="kpi rounded-xl border border-line p-3"><span className="text-xs uppercase tracking-wide text-ink-muted">New this period</span><b className="block font-mono text-xl">{r.in_period.new_reports}</b></div>
        <div className="kpi rounded-xl border border-line p-3"><span className="text-xs uppercase tracking-wide text-ink-muted">Resolved this period</span><b className="block font-mono text-xl">{r.in_period.resolved}</b></div>
        <div className="kpi rounded-xl border border-line p-3"><span className="text-xs uppercase tracking-wide text-ink-muted">Open now</span><b className="block font-mono text-xl">{open}</b></div>
        <div className="kpi rounded-xl border border-line p-3"><span className="text-xs uppercase tracking-wide text-ink-muted">All tickets</span><b className="block font-mono text-xl">{total}</b></div>
      </div>
      <div className="two mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
        <Dur d={r.durations.acknowledge} label="Median time to acknowledge (all time)" />
        <Dur d={r.durations.resolve} label="Median time to resolve (all time)" />
      </div>
      <p className="muted mt-1 text-xs text-ink-muted">Times run from each ticket's Submitted timestamp to its first Acknowledged / Resolved timestamp in the transition log. A median is shown only from 3 tickets.</p>

      <div className="two mt-4 grid grid-cols-[minmax(0,1fr)] gap-6 sm:grid-cols-2">
        <section>
          <h2 className="border-b border-line pb-1 text-lg font-semibold">By status</h2>
          <table className="w-full text-sm">
            <thead><tr><th className="py-1 text-left">Status</th><th className="n text-right">Tickets</th></tr></thead>
            <tbody>{STATUS_ORDER.map((s) => <tr key={s} className="border-b border-sand"><td className="py-1">{STATUS_LABEL[s]}</td><td className="n text-right font-mono">{r.status_counts[s] ?? 0}</td></tr>)}</tbody>
          </table>
        </section>
        <section>
          <h2 className="border-b border-line pb-1 text-lg font-semibold">By category</h2>
          <table className="w-full text-sm">
            <thead><tr><th className="py-1 text-left">Category</th><th className="n text-right">Open</th><th className="n text-right">All</th></tr></thead>
            <tbody>{Object.entries(r.by_category).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => (
              <tr key={k} className="border-b border-sand"><td className="py-1">{catLabel(k)}</td><td className="n text-right font-mono">{v.open}</td><td className="n text-right font-mono">{v.total}</td></tr>
            ))}</tbody>
          </table>
        </section>
      </div>

      <h2 className="mt-5 border-b border-line pb-1 text-lg font-semibold">Open items ({open})</h2>
      {open === 0 ? <p className="text-sm">No open tickets.</p> : (
        <table className="w-full text-sm">
          <thead><tr><th className="py-1 text-left">Ref</th><th className="text-left">Category</th><th className="text-left">Status</th><th className="text-left">Priority</th><th className="text-left">Assignee</th><th className="n text-right">Age (days)</th></tr></thead>
          <tbody>{r.open_items.map((o) => (
            <tr key={o.id} className="border-b border-sand">
              <td className="mono py-1 font-mono">{o.public_ref}</td><td>{catLabel(o.category)}</td><td>{o.status_label}</td>
              <td>{o.priority ?? "not set"}</td><td>{o.assignee ?? "-"}</td><td className="n text-right font-mono">{o.age_days}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="muted mt-4 text-xs text-ink-muted">Descriptions, photos and resident names are left out of this report on purpose.</p>
    </>
  );
}
