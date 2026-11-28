import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ExternalLink, Megaphone } from "lucide-react";
import { useAnnouncements } from "../lib/queries";
import { fmtDate } from "../lib/format";
import { Badge, ErrorState, SourceNote, Spinner } from "../components/ui";

/** Detail page for a published notice (from the public announcements list). */
export function NoticeDetail() {
  const { id } = useParams();
  const q = useAnnouncements();
  if (q.isLoading) return <div className="mx-auto max-w-3xl px-4 py-10"><Spinner /></div>;
  const a = q.data?.items.find((x) => x.id === id);
  if (q.isError || !a) return <div className="mx-auto max-w-3xl px-4 py-10"><ErrorState message="Notice not found. It may have been unpublished." /></div>;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link to="/" className="mb-6 inline-flex items-center gap-1 font-semibold text-forest"><ArrowLeft className="h-4 w-4" aria-hidden /> Home</Link>
      <p className="flex items-center gap-2">
        <Megaphone className="h-5 w-5 text-gold-700" aria-hidden />
        {a.is_sample ? <Badge tone="sample">Sample notice</Badge> : <Badge tone="verified">Township notice</Badge>}
        {a.severity === "advisory" && <Badge tone="alert">Advisory</Badge>}
      </p>
      <h1 className="mt-2 text-4xl font-semibold text-forest">{a.title}</h1>
      {(a.starts_at || a.expires_at) && (
        <p className="mt-2 text-ink-muted">{a.starts_at ? `From ${fmtDate(a.starts_at)}` : ""}{a.expires_at ? ` until ${fmtDate(a.expires_at)}` : ""}</p>
      )}
      <p className="mt-5 whitespace-pre-line text-lg">{a.body}</p>
      {a.source?.url && (
        <a href={a.source.url} target="_blank" rel="noopener noreferrer" className="mt-6 inline-flex items-center gap-2 rounded-full bg-forest px-5 py-2.5 font-semibold text-white">
          Official notice <ExternalLink className="h-4 w-4" aria-hidden />
        </a>
      )}
      <SourceNote source={a.source} />
    </div>
  );
}
