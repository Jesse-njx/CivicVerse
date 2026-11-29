import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { AlertTriangle, ExternalLink, Info, Loader2, RotateCw } from "lucide-react";
import type { SourceRef } from "../lib/api";
import { fmtDate, sourceLabel, STATUS_LABEL } from "../lib/format";

type Variant = "primary" | "secondary" | "ghost" | "gold" | "danger" | "night";

export function Button({ variant = "primary", size = "md", className, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  return (
    <button
      {...rest}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
        size === "sm" && "px-3.5 py-1.5 text-sm",
        size === "md" && "px-5 py-2.5",
        size === "lg" && "px-6 py-3.5 text-lg",
        variant === "primary" && "bg-forest text-white hover:bg-forest-600",
        variant === "secondary" && "bg-paper text-slate border border-line hover:bg-sand",
        variant === "ghost" && "text-forest hover:bg-forest-50",
        variant === "gold" && "bg-gold text-slate hover:brightness-95",
        variant === "danger" && "bg-alert text-white hover:brightness-110",
        variant === "night" && "bg-sand text-slate border border-line hover:bg-line",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "sample" | "verified" | "community" | "alert" | "lake" | "gold"; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide",
        tone === "neutral" && "bg-sand text-slate",
        tone === "sample" && "bg-gold-50 text-gold-700 ring-1 ring-gold/60",
        tone === "verified" && "bg-forest-50 text-forest ring-1 ring-forest/20",
        tone === "community" && "bg-lake-50 text-lake-700 ring-1 ring-lake/20",
        tone === "alert" && "bg-alert-50 text-alert ring-1 ring-alert/30",
        tone === "lake" && "bg-lake text-white",
        tone === "gold" && "bg-gold text-slate",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function SourceNote({ source, compact = false }: { source: SourceRef | null | undefined; compact?: boolean }) {
  if (!source) return null;
  const tone = source.verification_status === "verified" ? "verified" : source.verification_status === "sample" ? "sample" : "community";
  return (
    <div className={clsx("text-sm text-ink-muted", compact ? "flex flex-wrap items-center gap-2" : "mt-3 border-t border-line pt-3")}>
      <Badge tone={tone}>{sourceLabel(source.verification_status)}</Badge>{" "}
      {source.url ? (
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline decoration-line underline-offset-2 hover:text-forest">
          {source.publisher}
          <ExternalLink className="ml-0.5 inline h-3 w-3" aria-hidden />
        </a>
      ) : (
        <span>{source.publisher}</span>
      )}
      {source.verification_status !== "sample" && <span> · checked {fmtDate(source.retrieved_at)}</span>}
    </div>
  );
}

/** One set of status colours for badges, map pins, bars and live flashes (resident side and console alike). */
export const STATUS_HEX: Record<string, string> = {
  submitted: "#B97A1E", acknowledged: "#4A6FA5", assigned: "#7A6C9E", in_progress: "#1E8A7A", resolved: "#2E8B4E", closed: "#7D857F",
};
export const STATUS_TONE: Record<string, string> = {
  submitted: "bg-[#FBF0DA] text-[#7A4E0C] ring-[#B97A1E]/45",
  acknowledged: "bg-[#E8EEF7] text-[#2F4F7F] ring-[#4A6FA5]/40",
  assigned: "bg-[#EEEBF5] text-[#51457A] ring-[#7A6C9E]/40",
  in_progress: "bg-[#DFF2EE] text-[#0F5F53] ring-[#1E8A7A]/40",
  resolved: "bg-[#E2F2E6] text-[#1F5C3D] ring-[#2E8B4E]/40",
  closed: "bg-[#EEEDE8] text-[#4F5852] ring-[#7D857F]/40",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span className={clsx("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-sm font-bold ring-1", STATUS_TONE[status], className)}>
      <span className="h-2 w-2 rounded-full" style={{ background: STATUS_HEX[status] ?? "currentColor" }} aria-hidden />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function Card({ className, children, as: As = "div" }: { className?: string; children: ReactNode; as?: "div" | "article" | "section" | "li" }) {
  return <As className={clsx("rounded-[var(--radius-card)] border border-line bg-paper shadow-[var(--shadow-soft)]", className)}>{children}</As>;
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-6 text-ink-muted" role="status">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> {label}…
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-alert-50 p-4 text-alert" role="alert">
      <AlertTriangle className="h-5 w-5" aria-hidden />
      <span className="font-semibold">{message}</span>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden /> Try again
        </Button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line p-8 text-center text-ink-muted">{children}</div>;
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "demo" }) {
  return (
    <div className={clsx("flex items-start gap-2 rounded-xl px-4 py-3 text-sm", tone === "demo" ? "bg-gold-50 text-gold-700" : "bg-lake-50 text-lake-700")}>
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-8">
      {eyebrow && <p className="micro mb-2 text-forest">{eyebrow}</p>}
      <h1 className="text-3xl font-bold text-forest md:text-4xl">{title}</h1>
      {children && <div className="mt-3 max-w-3xl text-lg text-ink-muted">{children}</div>}
    </div>
  );
}
