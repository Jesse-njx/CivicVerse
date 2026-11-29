import clsx from "clsx";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { MOTION, splitNumber, useChangeKey, useCountUp, useMounted, useReducedMotion } from "../lib/motion";

/** A value that counts up to its real number on load and whenever it changes. Non-numeric values render as-is. */
export function AnimatedValue({ value }: { value: ReactNode }) {
  const parts = splitNumber(value);
  const n = useCountUp(parts ? parts.n : null);
  if (!parts || n === null) return <>{value}</>;
  return <>{parts.prefix}{n.toFixed(parts.decimals)}{parts.suffix}</>;
}

/** (i) button with the methodology. Opens on hover, keyboard focus or click; Esc-free because it never traps focus. */
export function HowPopover({ how, align = "right" }: { how: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="group relative inline-flex" onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label="How this is computed" aria-expanded={open} aria-describedby={id}
        onClick={() => setOpen((v) => !v)} onBlur={() => setOpen(false)}
        className="grid h-6 w-6 place-items-center rounded-full text-ink-muted transition-colors hover:bg-sand hover:text-slate">
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span role="tooltip" id={id}
        className={clsx("pointer-events-none absolute top-7 z-30 w-64 rounded-xl border border-line bg-night-2 p-3 text-xs font-normal normal-case leading-relaxed tracking-normal text-slate shadow-[var(--shadow-lift)] transition duration-150",
          align === "right" ? "right-0" : "left-0",
          open ? "visible translate-y-0 opacity-100" : "invisible -translate-y-1 opacity-0 group-hover:visible group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:visible group-focus-within:translate-y-0 group-focus-within:opacity-100")}>
        {how}
      </span>
    </span>
  );
}

/**
 * KPI card: number first. Mono label above, a 40px+ tabular value, one line of context,
 * and the "how this is computed" text behind an (i) popover. `tone` colours only the left rule.
 */
export function KpiCard({ label, value, sub, how, testId, loading = false, tone }:
  { label: string; value: ReactNode; sub?: ReactNode; how: string; dark?: boolean; testId?: string; loading?: boolean; tone?: string }) {
  const changed = useChangeKey(loading ? undefined : typeof value === "object" ? undefined : value);
  const valueRef = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!changed || reduce || !valueRef.current?.animate) return;
    valueRef.current.animate([{ transform: "scale(1)" }, { transform: "scale(1.08)", offset: 0.3 }, { transform: "scale(1)" }],
      { duration: MOTION.slow, easing: "cubic-bezier(.22,1,.36,1)" });
  }, [changed, reduce]);
  return (
    <li className="relative flex min-w-0 flex-col rounded-2xl border border-line bg-paper py-3.5 pl-4 pr-3 shadow-[var(--shadow-soft)]"
      style={{ ["--flash" as string]: tone ?? "var(--color-cyan)" }}>
      <span aria-hidden className="absolute inset-y-3 left-0 w-[3px] rounded-r-full" style={{ background: tone ?? "var(--color-night-line)" }} />
      {changed > 0 && <span key={changed} className="kpi-ring" aria-hidden />}
      <div className="flex items-start justify-between gap-2">
        <p className="micro min-w-0 pt-1 leading-snug text-ink-muted">{label}</p>
        <HowPopover how={how} />
      </div>
      <p className={clsx("mt-1 font-mono text-[2.6rem] font-bold leading-none tracking-tight text-white tnum", loading && "animate-pulse opacity-40")} data-testid={testId}>
        {loading ? "…" : <span ref={valueRef} className="inline-block origin-left"><AnimatedValue value={value} /></span>}
      </p>
      <p className="mt-2 truncate text-sm text-ink-muted">{sub ?? " "}</p>
    </li>
  );
}

/** Small horizontal bar chart (no chart library). Values are real counts; bars grow to them on mount and on change. */
export function BarList({ rows, label }: { rows: { key: string; label: string; value: number; accent?: number; color?: string }[]; dark?: boolean; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const mounted = useMounted();
  return (
    <ul className="space-y-2" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_3rem] items-center gap-2 text-sm">
          <span className="truncate text-slate/85">{r.label}</span>
          <span className="relative h-2.5 overflow-hidden rounded-full bg-sand" aria-hidden>
            <span className="bar-fill absolute inset-0 rounded-full opacity-35"
              style={{ background: r.color ?? "var(--color-cyan)", transform: `scaleX(${mounted ? r.value / max : 0})` }} />
            {r.accent !== undefined && (
              <span className="bar-fill absolute inset-0 rounded-full"
                style={{ background: r.color ?? "var(--color-cyan)", transform: `scaleX(${mounted ? r.accent / max : 0})`, transitionDelay: "80ms" }} />
            )}
            {r.accent === undefined && (
              <span className="bar-fill absolute inset-0 rounded-full"
                style={{ background: r.color ?? "var(--color-cyan)", transform: `scaleX(${mounted ? r.value / max : 0})` }} />
            )}
          </span>
          <span className="text-right font-mono font-bold text-white tnum">
            {r.accent !== undefined ? <><AnimatedValue value={r.accent} /><span className="text-ink-muted">/<AnimatedValue value={r.value} /></span></> : <AnimatedValue value={r.value} />}
          </span>
        </li>
      ))}
    </ul>
  );
}
