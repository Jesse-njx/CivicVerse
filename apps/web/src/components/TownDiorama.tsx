import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from "react";
import { Hand, Sun, Sunrise, Sunset } from "lucide-react";
import clsx from "clsx";
import type { Town, TownIssue, TownPick, TownPlace, TownStop } from "../scene/town";
import { TOWN } from "../lib/api";
import { withBase } from "../lib/basePath";
import { gestureSupported, startGestures } from "../lib/gesture";

export interface DioramaHandle {
  setProgress: (p: number) => void;
  stats: () => ReturnType<Town["stats"]> | null;
}

let geoCache: Promise<GeoJSON.FeatureCollection> | null = null;
const loadGeo = () => (geoCache ??= fetch(`/api/v1/towns/${TOWN}/basemap.geojson`).then((r) => {
  if (!r.ok) throw new Error("basemap unavailable");
  return r.json();
}).catch((e) => { geoCache = null; throw e; }));

export function dioramaSupported(): boolean {
  try {
    if (new URLSearchParams(location.search).get("webgl") === "0") return false;
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * The 3D town. three.js and the scene are fetched only when this mounts; until the first frame a styled
 * poster (the aerial photograph) holds the slot, and `fallback` replaces it entirely when WebGL is missing.
 */
export const TownDiorama = forwardRef<DioramaHandle, {
  places: TownPlace[]; issues: TownIssue[]; stops: TownStop[]; selected: { id: string; lon: number; lat: number } | null;
  onPick: (p: TownPick) => void; reduced: boolean; fallback: ReactNode; className?: string; controls?: boolean; shift?: number;
}>(function TownDiorama({ places, issues, stops, selected, onPick, reduced, fallback, className, controls = true, shift = 0 }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const town = useRef<Town | null>(null);
  const pending = useRef(0);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const [state, setState] = useState<"loading" | "ready" | "failed">(() => (dioramaSupported() ? "loading" : "failed"));
  const [day, setDay] = useState(80);
  const [gesture, setGesture] = useState(false);
  const [gestureNote, setGestureNote] = useState<string | null>(null);
  const session = useRef<{ stop: (reason?: string) => void } | null>(null);

  useImperativeHandle(ref, () => ({
    setProgress: (p) => { pending.current = p; town.current?.setProgress(p); },
    stats: () => town.current?.stats() ?? null,
  }), []);

  useEffect(() => {
    if (state === "failed" || !host.current) return;
    let dead = false;
    const el = host.current;
    Promise.all([import("../scene/town"), loadGeo(), document.fonts?.ready]).then(([m, geo]) => {
      if (dead) return;
      town.current = m.createTown(el, geo, { reduced, onPick: (p) => pickRef.current(p) });
      town.current.setProgress(pending.current);
      (window as unknown as { __town?: Town }).__town = town.current;
      setState("ready");
    }).catch(() => { if (!dead) setState("failed"); });
    return () => {
      dead = true;
      session.current?.stop("leave");
      town.current?.dispose();
      town.current = null;
    };
    // the scene is built once; data arrives through the effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (state === "ready") town.current?.setPlaces(places); }, [state, places]);
  useEffect(() => { if (state === "ready") town.current?.setIssues(issues); }, [state, issues]);
  useEffect(() => { if (state === "ready") town.current?.setStops(stops); }, [state, stops]);
  useEffect(() => { if (state === "ready") town.current?.setDay(day / 100); }, [state, day]);
  useEffect(() => { if (state === "ready") town.current?.setShift(shift); }, [state, shift]);
  useEffect(() => {
    if (state === "ready") town.current?.select(selected?.id ?? null, selected ?? undefined);
  }, [state, selected]);

  const toggleGesture = async () => {
    if (session.current) { session.current.stop("button"); return; }
    setGestureNote(null);
    setGesture(true);
    try {
      session.current = await startGestures({
        loadVision: () => import("@mediapipe/tasks-vision"),
        wasmUrl: withBase("/vendor/mediapipe/wasm"),
        modelUrl: withBase("/vendor/mediapipe/hand_landmarker.task"),
        privacy: "Camera processed locally, never uploaded.",
        legend: [["Open palm", "move to orbit the town"], ["Pinch", "hold and move up / down to zoom"]],
        onFrame: (f) => {
          const h = f.hands[0];
          if (f.lost || !h || f.reacquired) return; // hand lost: the camera freezes, it never jumps
          if (h.pinch) town.current?.zoom(1 + h.dy * 2.6);
          else if (h.open) town.current?.orbit(h.dx * 3);
        },
        onStop: () => { session.current = null; setGesture(false); },
      });
    } catch (e) {
      session.current = null;
      setGesture(false);
      setGestureNote(e instanceof DOMException && e.name === "NotAllowedError" ? "Camera permission declined. Gesture mode stays off." : "Gesture mode could not start on this device.");
    }
  };

  if (state === "failed") return <>{fallback}</>;
  return (
    <div className={clsx("overflow-hidden", className)}>
      {/* poster: content first, the diorama fades in over it */}
      <div className={clsx("absolute inset-0 transition-opacity duration-1000", state === "ready" ? "opacity-0" : "opacity-100")} aria-hidden>
        <img src={withBase("/photos/st-jacobs-aerial-sm.webp")} alt="" className="h-full w-full scale-110 object-cover blur-md" />
        <div className="absolute inset-0 bg-gradient-to-b from-gold/40 via-cream/40 to-cream" />
      </div>
      <div ref={host} className={clsx("absolute inset-0 transition-opacity duration-1000", state === "ready" ? "opacity-100" : "opacity-0")} role="img"
        aria-label="3D model of St. Jacobs built from OpenStreetMap data. Amber pins are published places; coloured markers are service requests. The same places are listed below." data-testid="town-diorama" />
      {controls && state === "ready" && (
        <div className="absolute right-4 top-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-center justify-end gap-2 lg:right-14">
          {gestureNote && <span className="rounded-full bg-paper/95 px-3 py-1 text-xs font-semibold text-alert shadow">{gestureNote}</span>}
          {gestureSupported() && (
            <button type="button" onClick={toggleGesture} aria-pressed={gesture} data-testid="gesture-toggle" title="Opt-in: uses your camera in this browser only"
              className={clsx("inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold shadow-[var(--shadow-soft)]", gesture ? "bg-forest text-white" : "bg-paper/95 text-slate hover:bg-paper")}>
              <Hand className="h-4 w-4" aria-hidden /> {gesture ? "Gesture on · Esc" : "Gesture mode"}
            </button>
          )}
          <label className="flex items-center gap-2 rounded-full bg-paper/95 px-3.5 py-2 text-sm font-semibold text-slate shadow-[var(--shadow-soft)]">
            <Sunrise className="h-4 w-4 text-gold-700" aria-hidden />
            <span className="sr-only">Time of day (relights the model)</span>
            <input type="range" min={0} max={100} value={day} onChange={(e) => setDay(Number(e.target.value))} className="cv-day w-28 sm:w-36" data-testid="day-slider"
              aria-valuetext={day < 25 ? "Morning" : day < 62 ? "Midday" : day < 92 ? "Golden hour" : "Dusk"} />
            {day < 62 ? <Sun className="h-4 w-4 text-gold-700" aria-hidden /> : <Sunset className="h-4 w-4 text-gold-700" aria-hidden />}
          </label>
        </div>
      )}
    </div>
  );
});
