import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { useUI } from "../state/ui";
import ConciergeChat from "./ConciergeChat";

/** Floating concierge drawer (does not cover the whole page on desktop). Esc closes; focus is trapped. */
export default function AssistantPanel() {
  const open = useUI((s) => s.assistantOpen);
  const setOpen = useUI((s) => s.setAssistantOpen);
  const ref = useRef<HTMLDivElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    lastFocus.current = document.activeElement as HTMLElement;
    const el = ref.current!;
    el.querySelector<HTMLElement>("textarea, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (e.key === "Tab") {
        const f = el.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea, input, select, summary, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      lastFocus.current?.focus?.();
    };
  }, [open, setOpen]);

  if (!open) return null;
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="assistant-title"
      className="drawer-in fixed inset-x-2 bottom-2 top-16 z-50 flex flex-col rounded-3xl border border-line bg-night-2 p-4 shadow-[var(--shadow-lift)] sm:inset-x-auto sm:right-5 sm:top-auto sm:h-[min(720px,calc(100vh-7rem))] sm:w-[440px]">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 id="assistant-title" className="text-2xl font-semibold text-forest">Town concierge</h2>
          <p className="text-xs text-ink-muted">Demo assistant - not a Township employee. It never submits anything for you.</p>
        </div>
        <div className="flex items-center gap-1">
          <Link to="/assistant" onClick={() => setOpen(false)} className="rounded-full px-2 py-1 text-sm font-semibold text-forest underline">Full page</Link>
          <button type="button" onClick={() => setOpen(false)} className="rounded-full p-2 hover:bg-sand" aria-label="Close assistant"><X className="h-5 w-5" aria-hidden /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1"><ConciergeChat compact /></div>
    </div>
  );
}
