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
        variant === "primary" && "bg-cyan text-night hover:brightness-110",
        variant === "secondary" && "bg-paper text-slate border border-line hover:bg-sand",
        variant === "ghost" && "text-forest hover:bg-forest-50",
        variant === "gold" && "bg-gold text-night hover:brightness-95",
        variant === "danger" && "bg-alert text-white hover:brightness-110",
        variant === "night" && "bg-night-3 text-white border border-night-line hover:bg-night-line",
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
        tone === "gold" && "bg-gold text-night",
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
  submitted: "#F2B36B", acknowledged: "#E8D36A", assigned: "#3FD0E0", in_progress: "#4AA8DD", resolved: "#5BC08A", closed: "#7C8B96",
};
export const STATUS_TONE: Record<string, string> = {
  submitted: "bg-[#F2B36B]/15 text-[#F7C98F] ring-[#F2B36B]/45",
  acknowledged: "bg-[#E8D36A]/15 text-[#EEDD8A] ring-[#E8D36A]/45",
  assigned: "bg-[#3FD0E0]/15 text-[#7FE2EC] ring-[#3FD0E0]/45",
  in_progress: "bg-[#4AA8DD]/20 text-[#8CCBF0] ring-[#4AA8DD]/55",
  resolved: "bg-[#5BC08A]/15 text-[#8AD9AE] ring-[#5BC08A]/45",
  closed: "bg-[#7C8B96]/15 text-[#AEBBC4] ring-[#7C8B96]/45",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span className={clsx("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-sm font-bold ring-1", STATUS_TONE[status], className)}>
      <span className="h-2 w-2 rounded-full bg-current" aria-hidden />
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
      {eyebrow && <p className="micro mb-2 text-cyan">{eyebrow}</p>}
      <h1 className="text-3xl font-bold text-forest md:text-4xl">{title}</h1>
      {children && <div className="mt-3 max-w-3xl text-lg text-ink-muted">{children}</div>}
    </div>
  );
}
