import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowLeft, Check, MapPin, Plus, UserRound } from "lucide-react";
import { api, ApiError, errorMessage, paneUrl, type Issue, type TimelineItem } from "../lib/api";
import { fmtDateTime, ISSUE_CATEGORIES, relTime, STATUS_LABEL } from "../lib/format";
import { roleOf, useSession } from "../lib/session";
import { useLive, usePollInterval } from "../lib/live";
import DemoLogin from "../components/DemoLogin";
import TownMap from "../components/TownMap";
import { Lifecycle } from "../components/motion";
import { Button, Empty, ErrorState, Notice, PageHeader, Spinner, StatusBadge } from "../components/ui";

const PUBLIC_STEPS = ["submitted", "acknowledged", "assigned", "in_progress", "resolved"] as const;
const catLabel = (c: string) => ISSUE_CATEGORIES.find((x) => x.value === c)?.label ?? c;

function Gate({ children }: { children: React.ReactNode }) {
  const s = useSession();
  const role = roleOf(s.data);
  if (s.isLoading) return <div className="mx-auto max-w-3xl px-4 py-10"><Spinner /></div>;
  if (role === "visitor") {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        <PageHeader eyebrow="My requests" title="Track your requests" />
        <div className="rounded-[2rem] border border-line bg-paper p-6">
          <DemoLogin only={["resident_a", "resident_b"]} title="Choose a sample resident to see their requests" />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function Progress({ status }: { status: string }) {
  const idx = status === "closed" ? PUBLIC_STEPS.length : PUBLIC_STEPS.indexOf(status as (typeof PUBLIC_STEPS)[number]);
  return (
    <ol className="grid grid-cols-5 gap-1" aria-label={`Status: ${STATUS_LABEL[status] ?? status}`}>
      {PUBLIC_STEPS.map((st, i) => (
        <li key={st} className="flex flex-col gap-1.5">
          <span className={clsx("h-2 rounded-full", i <= idx ? "bg-forest" : "bg-line")} />
          <span className={clsx("text-xs", i === idx ? "font-bold text-forest" : "text-ink-muted")}>{STATUS_LABEL[st]}</span>
        </li>
      ))}
    </ol>
  );
}

export default function Requests() {
  return <Gate><RequestList /></Gate>;
}

function RequestList() {
  const poll = usePollInterval();
  const s = useSession();
  const q = useQuery({ queryKey: ["me", "issues"], queryFn: ({ signal }) => api<{ items: Issue[] }>("/api/v1/me/issues", { signal }), refetchInterval: poll });
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <PageHeader eyebrow="My requests" title="Your requests">
        Signed in as <strong>{s.data?.user?.display_name}</strong>. Only you and authorised demo staff can see these. Status changes appear here live.
      </PageHeader>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Link to="/report" className="inline-flex items-center gap-2 rounded-full bg-forest px-5 py-2.5 font-semibold text-white"><Plus className="h-4 w-4" aria-hidden /> Report an issue</Link>
        <LiveLabel />
      </div>
      {q.isLoading && <Spinner />}
      {q.isError && <ErrorState message="Could not load your requests." onRetry={() => q.refetch()} />}
      {q.data?.items.length === 0 && <Empty>No requests yet. Reports you make in this demo appear here.</Empty>}
      <ul className="space-y-3" data-testid="my-requests">
        {q.data?.items.map((i) => (
          <li key={i.id}>
            <Link to={`/requests/${i.id}`} viewTransition style={{ viewTransitionName: `ticket-${i.public_ref.replace(/[^a-zA-Z0-9]/g, "")}` }} className="block rounded-[var(--radius-card)] border border-line bg-paper p-5 hover:border-forest">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-bold">{i.public_ref}</span>
                <StatusBadge status={i.status} />
              </div>
              <p className="mt-1 font-semibold">{catLabel(i.category)}</p>
              <p className="mt-1 line-clamp-2 text-ink-muted">{i.description}</p>
              <p className="mt-2 text-sm text-ink-muted">Updated {relTime(i.updated_at)}</p>
              <div className="mt-3"><Progress status={i.status} /></div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LiveLabel() {
  const mode = useLive((s) => s.mode);
  return (
    <span className="inline-flex items-center gap-2 text-sm text-ink-muted" role="status">
      <span className={clsx("h-2.5 w-2.5 rounded-full", mode === "sse" ? "bg-forest" : mode === "polling" ? "bg-gold" : "bg-line")} aria-hidden />
      {mode === "sse" ? "Live updates on" : mode === "polling" ? "Live connection unavailable - refreshing every 3 s" : "Connecting…"}
    </span>
  );
}

export function RequestDetail() {
  return <Gate><Detail /></Gate>;
}

function Detail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const poll = usePollInterval();
  const issue = useQuery({ queryKey: ["issue", id], queryFn: ({ signal }) => api<Issue>(`/api/v1/issues/${id}`, { signal }), refetchInterval: poll, retry: false });
  const tl = useQuery({
    queryKey: ["issue", id, "timeline"],
    queryFn: ({ signal }) => api<{ items: TimelineItem[] }>(`/api/v1/issues/${id}/timeline`, { signal }),
    refetchInterval: poll, retry: false, enabled: issue.isSuccess,
  });
  const [addition, setAddition] = useState("");
  const add = useMutation({
    mutationFn: () => api<Issue>(`/api/v1/issues/${id}/description`, { method: "PATCH", json: { addition, expected_version: issue.data!.version } }),
    onSuccess: (d) => {
      qc.setQueryData(["issue", id], d);
      qc.invalidateQueries({ queryKey: ["issue", id, "timeline"] });
      setAddition("");
    },
    onError: (e) => { if (e instanceof ApiError && e.status === 409) qc.invalidateQueries({ queryKey: ["issue", id] }); },
  });

  if (issue.isLoading) return <div className="mx-auto max-w-3xl px-4 py-10"><Spinner /></div>;
  if (issue.isError || !issue.data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <ErrorState message={issue.error instanceof ApiError && issue.error.status === 404 ? "Request not found (or it belongs to someone else)." : "Could not load this request."} />
        <Link to="/requests" className="mt-4 inline-block font-semibold text-forest underline">Back to my requests</Link>
      </div>
    );
  }
  const i = issue.data;
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <Link to="/requests" className="mb-6 inline-flex items-center gap-1 font-semibold text-forest"><ArrowLeft className="h-4 w-4" aria-hidden /> My requests</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-4xl font-bold text-forest" style={{ viewTransitionName: `ticket-${i.public_ref.replace(/[^a-zA-Z0-9]/g, "")}` }}>{i.public_ref}</h1>
        <span data-testid="issue-status" aria-live="polite"><StatusBadge status={i.status} /></span>
      </div>
      <p className="mt-1 text-lg font-semibold">{catLabel(i.category)}</p>
      <div className="mt-5"><Progress status={i.status} /></div>
      <div className="mt-3"><LiveLabel /></div>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-6">
          <section className="rounded-[var(--radius-card)] border border-line bg-paper p-5">
            <h2 className="text-xl font-semibold">Description</h2>
            <p className="mt-2 whitespace-pre-line">{i.description}</p>
            {i.owner_can_edit ? (
              <form className="mt-4 space-y-2" onSubmit={(e) => { e.preventDefault(); if (addition.trim().length >= 3) add.mutate(); }}>
                <label htmlFor="add" className="font-bold">Add more details</label>
                <textarea id="add" rows={3} maxLength={1000} value={addition} onChange={(e) => setAddition(e.target.value)} className="w-full rounded-2xl border border-line bg-cream px-4 py-3" />
                <Button type="submit" size="sm" disabled={add.isPending || addition.trim().length < 3}>{add.isPending ? "Saving…" : "Add details"}</Button>
                {addition.trim().length < 3 && <span className="ml-2 text-xs text-ink-muted">Type at least 3 characters.</span>}
                {add.isError && <p role="alert" className="text-sm font-semibold text-alert">{errorMessage(add.error)}</p>}
              </form>
            ) : <p className="mt-3 text-sm text-ink-muted">Details can be added until staff assign the work.</p>}
          </section>
          <Lifecycle status={i.status} staffName={i.assigned_staff?.display_name} />
          <section className="rounded-[var(--radius-card)] border border-line bg-paper p-5" aria-labelledby="tl">
            <h2 id="tl" className="text-xl font-semibold">Timeline</h2>
            {tl.isLoading && <Spinner />}
            <ol className="mt-4 space-y-4 border-l-2 border-line pl-5" data-testid="timeline">
              {tl.data?.items.map((t) => (
                <li key={t.id} className="relative">
                  <span className="absolute -left-[29px] top-1 grid h-4 w-4 place-items-center rounded-full bg-forest text-white"><Check className="h-3 w-3" aria-hidden /></span>
                  <p className="font-semibold">
                    {t.kind === "note" ? (t.reason ?? "Note") : t.old_state ? `${STATUS_LABEL[t.old_state] ?? t.old_state} → ${STATUS_LABEL[t.new_state] ?? t.new_state}` : "Submitted"}
                  </p>
                  {t.kind !== "note" && t.reason && <p className="text-sm">{t.reason}</p>}
                  <p className="text-sm text-ink-muted">{t.actor} · {fmtDateTime(t.ts)}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <aside className="space-y-4">
          {i.attachments.map((a) => (
            <figure key={a.id} className="overflow-hidden rounded-2xl border border-line bg-paper">
              <img src={paneUrl(a.url)} alt="Photo attached to this request" className="w-full object-cover" />
              <figcaption className="px-3 py-1.5 text-xs text-ink-muted">Metadata removed · private (you and staff only)</figcaption>
            </figure>
          ))}
          <div className="h-48 overflow-hidden rounded-2xl border border-line">
            <TownMap variant="picker" pin={{ lat: i.location.lat, lon: i.location.lon }} className="h-full w-full"
              ariaLabel={`Map showing the reported location, ${i.location.lat.toFixed(5)}, ${i.location.lon.toFixed(5)}`} />
          </div>
          <div className="rounded-2xl border border-line bg-paper p-4 text-sm">
            <p className="flex items-center gap-1"><MapPin className="h-4 w-4" aria-hidden /> <span className="font-mono">{i.location.lat.toFixed(5)}, {i.location.lon.toFixed(5)}</span></p>
            <p className="mt-1 flex items-center gap-1"><UserRound className="h-4 w-4" aria-hidden /> {i.assigned_staff ? `Assigned to ${i.assigned_staff.display_name}` : "Not assigned yet"}</p>
            <p className="mt-1 text-ink-muted">Submitted {fmtDateTime(i.created_at)}</p>
          </div>
          <Notice tone="demo">Demo portal - not sent to municipal authorities.</Notice>
        </aside>
      </div>
    </div>
  );
}
