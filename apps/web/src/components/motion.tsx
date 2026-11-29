/** Motion layer for the Golden Hour identity: counting numbers, the town pulse ticker, the ticket journey, the cursor ring. */
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import clsx from "clsx";
import { useLive, type LiveEvent } from "../lib/live";
import { ISSUE_CATEGORIES, STATUS_LABEL, STATUS_ORDER } from "../lib/format";
import { useUI } from "../state/ui";

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

/** Numbers count from the value last shown to the new one; they never snap. */
export function CountUp({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const reduce = useUI((s) => s.reduceMotion);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduce) { shown.current = value; el.textContent = String(value); return; }
    const o = { v: shown.current };
    const changed = shown.current !== 0 && shown.current !== value;
    const tw = gsap.to(o, { v: value, duration: 0.9, ease: "power2.out", onUpdate: () => { shown.current = o.v; el.textContent = String(Math.round(o.v)); } });
    if (changed) gsap.fromTo(el, { scale: 1.25, color: "#C9761A" }, { scale: 1, color: "", duration: 0.7, ease: "back.out(2)", clearProps: "color,scale,transform" }); // the tick
    return () => { tw.kill(); };
  }, [value, reduce]);
  return <span ref={ref} className="inline-block tabular-nums">{value}</span>;
}

const catLabel = (c?: string) => ISSUE_CATEGORIES.find((x) => x.value === c)?.label ?? c ?? "Request";
function pulseLine(e: LiveEvent): string | null {
  if (!e.public_ref) return null;
  if (e.kind === "issue_created" || e.kind === "issue_submitted") return `New report · ${catLabel(e.category)} · ${e.public_ref}`;
  if (e.status) return `${e.public_ref} · now ${STATUS_LABEL[e.status] ?? e.status}`;
  return null;
}
function ago(at: number, now: number) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  return s < 8 ? "just now" : s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
}

/** Bottom-left, newspaper-style: the last few real live events, as they arrive over SSE. */
export function TownPulse() {
  const feed = useLive((s) => s.feed);
  const mode = useLive((s) => s.mode);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const seen = new Set<string>();
  const lines = feed.map((e) => ({ e, text: pulseLine(e) })).filter((x) => {
    if (!x.text || seen.has(x.text)) return false;
    seen.add(x.text);
    return true;
  }).slice(0, 3);
  if (mode === "off" || lines.length === 0) return null;
  return (
    <aside className="no-print pointer-events-none fixed bottom-4 left-4 z-30 w-[min(340px,calc(100vw-2rem))]" aria-label="Town pulse: live updates" data-testid="town-pulse">
      <div className="pointer-events-auto overflow-hidden rounded-xl border border-slate/15 bg-paper shadow-[var(--shadow-lift)]">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
          className="flex w-full items-center justify-between gap-2 border-b-2 border-double border-slate/30 px-3 py-1.5 text-left">
          <span className="font-display text-base font-semibold italic text-slate">The Town Pulse</span>
          <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-ink-muted">
            <span className={clsx("h-2 w-2 rounded-full", mode === "sse" ? "cv-live bg-gold" : "bg-ink-muted")} /> {mode === "sse" ? "live" : mode}
          </span>
        </button>
        {open && (
          <ol aria-live="polite">
            {lines.map(({ e, text }, i) => (
              <li key={`${e.at}-${text}`} className={clsx("cv-pulse-in flex items-baseline justify-between gap-3 px-3 py-1.5 text-sm", i > 0 && "border-t border-line text-ink-muted")}>
                <span className={clsx("min-w-0 truncate", i === 0 && "font-bold text-slate")}>{text}</span>
                <span className="shrink-0 font-mono text-[11px] text-ink-muted">{ago(e.at, now)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </aside>
  );
}

const JOURNEY = STATUS_ORDER.filter((s) => s !== "closed");
/**
 * The ticket's journey as a path: Reported → Acknowledged → Assigned → In progress → Resolved. The filled segment
 * draws itself when the status changes and the assigned staffer's initials travel along it.
 */
export function Lifecycle({ status, staffName }: { status: string; staffName?: string | null }) {
  const idx = status === "closed" ? JOURNEY.length - 1 : Math.max(0, JOURNEY.indexOf(status as (typeof JOURNEY)[number]));
  const pct = (idx / (JOURNEY.length - 1)) * 100;
  const initials = staffName ? staffName.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() : null;
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-paper p-5" data-testid="lifecycle" role="img" aria-label={`Progress: ${STATUS_LABEL[status] ?? status}, step ${idx + 1} of ${JOURNEY.length}`}>
      <div className="relative mx-3 mb-9 mt-6 h-1.5 rounded-full bg-sand">
        <div className="cv-journey absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-forest to-gold" style={{ width: `${pct}%` }} />
        {JOURNEY.map((s, i) => (
          <div key={s} className="absolute top-1/2" style={{ left: `${(i / (JOURNEY.length - 1)) * 100}%` }}>
            <span className={clsx("absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-colors delay-500 duration-500", i <= idx ? "h-4 w-4 border-forest bg-forest" : "h-3.5 w-3.5 border-line bg-paper")} />
            <span className={clsx("absolute top-4 -translate-x-1/2 whitespace-nowrap text-xs", i === idx ? "font-bold text-forest" : "text-ink-muted", i !== idx && "hidden sm:block")}>
              {i === 0 ? "Reported" : STATUS_LABEL[s] ?? s}
            </span>
          </div>
        ))}
        <span className="cv-journey absolute top-1/2 grid h-9 w-9 -translate-x-1/2 -translate-y-[130%] place-items-center rounded-full border-2 border-paper bg-gold font-mono text-xs font-bold text-slate shadow-[var(--shadow-soft)]"
          style={{ left: `${pct}%` }} title={staffName ? `Assigned to ${staffName}` : "Not assigned yet"}>
          {initials ?? "·"}
        </span>
      </div>
    </div>
  );
}

/** Soft dot + trailing ring that grows over interactive elements. Desktop pointers only; off for reduced motion and touch. */
export function CursorRing() {
  const fine = useMedia("(hover: hover) and (pointer: fine) and (min-width: 1024px)");
  const reduce = useUI((s) => s.reduceMotion);
  const ring = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fine || reduce) return;
    let x = -100, y = -100, rx = -100, ry = -100, big = false, raf = 0, seen = false;
    const move = (e: PointerEvent) => {
      x = e.clientX; y = e.clientY;
      if (!seen) { seen = true; rx = x; ry = y; }
      big = !!(e.target as Element | null)?.closest?.("a, button, [role=button], input, select, textarea, label, canvas");
      // magnetic primary CTAs: at most 4px of pull
      document.querySelectorAll<HTMLElement>(".cv-magnetic").forEach((el) => {
        const r = el.getBoundingClientRect();
        const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
        el.style.transform = Math.hypot(dx, dy) < 120 ? `translate(${Math.max(-4, Math.min(4, dx * 0.08))}px, ${Math.max(-4, Math.min(4, dy * 0.14))}px)` : "";
      });
    };
    const tick = () => {
      raf = requestAnimationFrame(tick);
      rx += (x - rx) * 0.18; ry += (y - ry) * 0.18;
      if (dot.current) dot.current.style.transform = `translate(${x}px, ${y}px)`;
      if (ring.current) ring.current.style.transform = `translate(${rx}px, ${ry}px) scale(${big ? 1.7 : 1})`;
    };
    window.addEventListener("pointermove", move);
    raf = requestAnimationFrame(tick);
    return () => { window.removeEventListener("pointermove", move); cancelAnimationFrame(raf); };
  }, [fine, reduce]);
  if (!fine || reduce) return null;
  return (
    <div className="no-print pointer-events-none fixed left-0 top-0 z-[90]" aria-hidden>
      <div ref={ring} className="absolute -left-4 -top-4 h-8 w-8 rounded-full border border-gold-700/60 transition-[border-color] will-change-transform" style={{ transform: "translate(-100px,-100px)" }} />
      <div ref={dot} className="absolute -left-[3px] -top-[3px] h-1.5 w-1.5 rounded-full bg-gold-700 will-change-transform" style={{ transform: "translate(-100px,-100px)" }} />
    </div>
  );
}
