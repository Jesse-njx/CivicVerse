import clsx from "clsx";
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { CountUp } from "./motion";

/** KPI card. `how` says how the number is computed; it is shown as a caption and as the tooltip. */
export function KpiCard({ label, value, sub, how, dark = false, testId, loading = false }:
  { label: string; value: ReactNode; sub?: ReactNode; how: string; dark?: boolean; testId?: string; loading?: boolean }) {
  return (
    <li title={how} className={clsx("flex flex-col rounded-[1.5rem] border p-4", dark ? "border-night-line bg-night-2" : "border-line bg-paper shadow-[var(--shadow-soft)]")}>
      <p className={clsx("text-[11px] font-bold uppercase tracking-[0.14em]", dark ? "text-white/55" : "text-ink-muted")}>{label}</p>
      <p className={clsx("mt-1 font-mono text-3xl font-bold", dark ? "text-white" : "text-slate", loading && "animate-pulse opacity-40")} data-testid={testId}>
        {loading ? "…" : typeof value === "number" ? <CountUp value={value} /> : value}
      </p>
      {sub && <p className={clsx("text-sm", dark ? "text-white/70" : "text-ink-muted")}>{sub}</p>}
      <p className={clsx("mt-auto flex items-start gap-1 pt-2 text-xs", dark ? "text-white/45" : "text-ink-muted/90")}>
        <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> <span>{how}</span>
      </p>
    </li>
  );
}

/** Small horizontal bar chart (no chart library). Values are real counts; the bar length is relative to the largest. */
export function BarList({ rows, dark = false, label }: { rows: { key: string; label: string; value: number; accent?: number }[]; dark?: boolean; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-1.5" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_2.5rem] items-center gap-2 text-sm">
          <span className={clsx("truncate", dark ? "text-white/80" : "text-slate")}>{r.label}</span>
          <span className={clsx("relative h-3 overflow-hidden rounded-full", dark ? "bg-night-3" : "bg-sand")} aria-hidden>
            <span className={clsx("absolute inset-y-0 left-0 rounded-full", dark ? "bg-cyan/40" : "bg-forest/30")} style={{ width: `${(r.value / max) * 100}%` }} />
            {r.accent !== undefined && (
              <span className={clsx("absolute inset-y-0 left-0 rounded-full", dark ? "bg-cyan" : "bg-forest")} style={{ width: `${(r.accent / max) * 100}%` }} />
            )}
          </span>
          <span className={clsx("text-right font-mono font-bold", dark ? "text-white" : "text-slate")}>
            {r.accent !== undefined ? `${r.accent}/${r.value}` : r.value}
          </span>
        </li>
      ))}
    </ul>
  );
}
