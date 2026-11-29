import { useEffect, useRef, useState } from "react";
import { useUI } from "../state/ui";

/**
 * Motion helpers. Everything here animates real values only: a count-up always ends on the number
 * the API returned, and with reduced motion (OS setting or the in-app toggle) the final state is shown at once.
 */

export const MOTION = { ease: [0.22, 1, 0.36, 1] as const, fast: 160, base: 260, slow: 520, slower: 900, count: 700 };

export function useReducedMotion() {
  return useUI((s) => s.reduceMotion);
}

/** Cubic-bezier(.22,1,.36,1) evaluated for a progress t in [0,1] (Newton iterations on x). */
function easeOut(t: number) {
  const [x1, y1, x2, y2] = MOTION.ease;
  const bx = (u: number) => 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3;
  const by = (u: number) => 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3;
  let u = t;
  for (let i = 0; i < 6; i++) {
    const dx = (bx(u + 1e-4) - bx(u)) / 1e-4 || 1;
    u = Math.min(1, Math.max(0, u - (bx(u) - t) / dx));
  }
  return by(u);
}

/** Animates from the currently displayed value to `target` (from 0 on first mount) with requestAnimationFrame. */
export function useCountUp(target: number | null, duration = MOTION.count) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState<number | null>(reduce ? target : target === null ? null : 0);
  const shownRef = useRef<number | null>(shown);
  shownRef.current = shown;
  useEffect(() => {
    if (target === null) {
      setShown(null);
      return;
    }
    const from = shownRef.current ?? 0;
    if (reduce || from === target) {
      setShown(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setShown(from + (target - from) * easeOut(p));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, reduce]);
  return shown;
}

/** Increments each time `value` changes after it first held a real value. Used as a React key to replay a one-shot pulse. */
export function useChangeKey(value: unknown) {
  const prev = useRef<unknown>(undefined);
  const [key, setKey] = useState(0);
  useEffect(() => {
    const real = (v: unknown) => v !== undefined && v !== null && v !== "-" && v !== "…";
    if (real(prev.current) && real(value) && prev.current !== value) setKey((k) => k + 1);
    prev.current = value;
  }, [value]);
  return key;
}

/** Splits "12.5 h" / "5°C" / 7 into a number and its suffix so the number can count while the unit stays. */
export function splitNumber(v: unknown): { n: number; decimals: number; prefix: string; suffix: string } | null {
  if (typeof v === "number" && Number.isFinite(v)) return { n: v, decimals: Number.isInteger(v) ? 0 : 1, prefix: "", suffix: "" };
  if (typeof v !== "string") return null;
  const m = /^([^\d-]*)(-?\d+(?:\.(\d+))?)(.*)$/.exec(v);
  if (!m) return null;
  return { n: Number(m[2]), decimals: m[3]?.length ?? 0, prefix: m[1], suffix: m[4] };
}

/**
 * Remembers ids and statuses between renders of a live list. Rows that appear after the first load are
 * marked "new" and rows whose status changed are marked "changed", each for `ms` milliseconds.
 */
export function useLiveMarks(items: { id: string; status: string }[] | undefined, ms = 1800) {
  const base = useRef<Map<string, string> | null>(null);
  const [marks, setMarks] = useState<Record<string, "new" | "changed">>({});
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!items) return;
    const prev = base.current;
    const next = new Map(items.map((i) => [i.id, i.status]));
    base.current = next;
    if (!prev) return;
    const add: Record<string, "new" | "changed"> = {};
    next.forEach((st, id) => {
      if (!prev.has(id)) add[id] = "new";
      else if (prev.get(id) !== st) add[id] = "changed";
    });
    const ids = Object.keys(add);
    if (!ids.length) return;
    setMarks((m) => ({ ...m, ...add }));
    window.setTimeout(() => {
      if (!alive.current) return;
      setMarks((m) => {
        const c = { ...m };
        ids.forEach((k) => delete c[k]);
        return c;
      });
    }, ms);
  }, [items, ms]);
  return marks;
}

/** True one animation frame after mount: lets bars render at 0 first and then transition to their value. */
export function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setM(true));
    return () => cancelAnimationFrame(r);
  }, []);
  return m;
}
