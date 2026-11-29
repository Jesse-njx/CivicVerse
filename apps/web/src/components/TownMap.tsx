import { useEffect, useRef, useState } from "react";
import type { Map as MLMap, Marker, StyleSpecification, ExpressionSpecification } from "maplibre-gl";
import { TOWN, type Place } from "../lib/api";
import { useUI } from "../state/ui";

/**
 * MapLibre wrapper.
 *  basemap "local": original cream/forest/lake style drawn from the bundled OpenStreetMap extract
 *                   (works offline, no tiles, no token).
 *  basemap "osm":   OpenFreeMap vector tiles (keyless). Falls back to "local" if they fail to load.
 * 3D: buildings with mapped OSM height/levels use that height; all other footprints get an
 * ILLUSTRATIVE height (labelled in the UI), never presented as measured.
 */

export interface IssuePoint {
  id: string;
  lat: number;
  lon: number;
  status: string;
  label: string;
}
export interface HeatCell {
  lat: number;
  lon: number;
  count: number;
  open?: number;
}

interface Props {
  variant: "hero" | "explore" | "admin" | "picker";
  places?: Place[];
  highlightIds?: string[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  issues?: IssuePoint[];
  heatCells?: HeatCell[];
  pin?: { lat: number; lon: number } | null;
  onPin?: (p: { lat: number; lon: number }) => void;
  basemap?: "local" | "osm";
  threeD?: boolean;
  intro?: boolean;
  showLabels?: boolean;
  className?: string;
  ariaLabel: string;
  onReady?: (map: MLMap) => void;
}

const CENTER: [number, number] = [-80.5536, 43.5392];
const OPENFREEMAP = "https://tiles.openfreemap.org/styles/liberty";
const svg = (d: string) =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS: Record<string, string> = {
  library: svg('<path d="M4 19.5V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2z"/><path d="M8 7h8"/>'),
  community: svg('<path d="M3 21h18"/><path d="M5 21V9l7-5 7 5v12"/><path d="M10 21v-6h4v6"/>'),
  parks: svg('<path d="M12 22v-6"/><path d="M12 3l6 9h-4l4 5H6l4-5H6z"/>'),
  food_shops: svg('<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10h2a2 2 0 0 1 0 4h-2"/><path d="M8 3v3M12 3v3"/>'),
  public_services: svg('<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M12 8v6M9 11h6"/>'),
  transit: svg('<rect x="5" y="3" width="14" height="13" rx="3"/><path d="M5 11h14M8 20l-2 2M16 20l2 2M9 16v4M15 16v4"/>'),
  event: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
};
const STATUS_COLOR: Record<string, string> = {
  submitted: "#F2B36B", acknowledged: "#E8D36A", assigned: "#F5B95F", in_progress: "#2189B0", resolved: "#5BC08A", closed: "#7C8B96",
};

let geoCache: Promise<GeoJSON.FeatureCollection> | null = null;
function loadTownGeo() {
  geoCache ??= fetch(`/api/v1/towns/${TOWN}/basemap.geojson`).then((r) => {
    if (!r.ok) throw new Error("basemap unavailable");
    return r.json();
  });
  return geoCache;
}

const illustrativeHeight: ExpressionSpecification = [
  "case",
  ["has", "height_m"], ["get", "height_m"],
  ["match", ["get", "kind"], ["church"], 13, ["retail", "commercial", "industrial", "warehouse", "public"], 8, ["apartments"], 10, 5.5],
];

function localStyle(geo: GeoJSON.FeatureCollection, dark: boolean, threeD: boolean): StyleSpecification {
  const c = dark
    ? { bg: "#0C1724", green: "#11302B", water: "#123B52", wline: "#1F6E90", road: "#2C4459", major: "#3D5C77", path: "#223649", bld: "#1C2F40", bldTop: "#24405A", rail: "#4A6278" }
    : { bg: "#F1EEE3", green: "#D5E4CB", water: "#A9D3E6", wline: "#6DB3D3", road: "#FFFFFF", major: "#FBE3BD", path: "#E2DCCB", bld: "#E5DED0", bldTop: "#D9CFBC", rail: "#9A8F7A" };
  return {
    version: 8,
    sources: { town: { type: "geojson", data: geo } },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": c.bg } },
      { id: "green", type: "fill", source: "town", filter: ["==", ["get", "layer"], "green"], paint: { "fill-color": c.green, "fill-opacity": 0.95 } },
      { id: "water", type: "fill", source: "town", filter: ["==", ["get", "layer"], "water"], paint: { "fill-color": c.water } },
      { id: "waterway", type: "line", source: "town", filter: ["==", ["get", "layer"], "waterway"],
        paint: { "line-color": c.wline, "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.5, 17, 6] } },
      { id: "path", type: "line", source: "town", filter: ["all", ["==", ["get", "layer"], "road"], ["==", ["get", "cls"], "path"]],
        paint: { "line-color": c.path, "line-width": 1.2, "line-dasharray": [2, 1.5] } },
      { id: "road-casing", type: "line", source: "town", filter: ["all", ["==", ["get", "layer"], "road"], ["!=", ["get", "cls"], "path"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": dark ? "#08111B" : "#D8D0BD", "line-width": ["interpolate", ["linear"], ["zoom"], 13, 1.5, 17, ["match", ["get", "cls"], "major", 16, "medium", 12, 9]] } },
      { id: "road", type: "line", source: "town", filter: ["all", ["==", ["get", "layer"], "road"], ["!=", ["get", "cls"], "path"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["match", ["get", "cls"], "major", c.major, c.road],
                 "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.8, 17, ["match", ["get", "cls"], "major", 12, "medium", 9, 6]] } },
      { id: "rail", type: "line", source: "town", filter: ["==", ["get", "layer"], "rail"],
        paint: { "line-color": c.rail, "line-width": 2, "line-dasharray": [3, 2] } },
      threeD
        ? { id: "building", type: "fill-extrusion", source: "town", filter: ["==", ["get", "layer"], "building"],
            paint: { "fill-extrusion-color": ["case", ["==", ["get", "height_source"], "osm"], dark ? "#F5B95F" : "#F2B36B", c.bldTop],
                     "fill-extrusion-height": illustrativeHeight, "fill-extrusion-opacity": 0.92 } }
        : { id: "building", type: "fill", source: "town", filter: ["==", ["get", "layer"], "building"],
            paint: { "fill-color": c.bld, "fill-outline-color": c.bldTop } },
    ],
  };
}

function hasWebGL() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export default function TownMap(props: Props) {
  const { variant, basemap = "local", threeD = false, intro = false, ariaLabel, className } = props;
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const pinMarker = useRef<Marker | null>(null);
  const issuesPrimed = useRef(false);
  const mountedAt = useRef(performance.now());
  const clusters = useRef<Marker[]>([]);
  const reclusterRef = useRef<() => void>(() => undefined);
  const [status, setStatus] = useState<"loading" | "ready" | "nowebgl" | "error">("loading");
  const [usedBasemap, setUsedBasemap] = useState<"local" | "osm">(basemap);
  const reduceMotion = useUI((s) => s.reduceMotion);
  const dark = variant === "admin";
  const geoRef = useRef<GeoJSON.FeatureCollection | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  // create map
  useEffect(() => {
    if (!ref.current) return;
    if (!hasWebGL()) {
      setStatus("nowebgl");
      return;
    }
    let cancelled = false;
    let map: MLMap | null = null;
    // Re-creating the map (basemap / 3D switch) must re-run the marker and pin effects once it is ready again.
    setStatus("loading");
    (async () => {
      try {
        const [ml, geo] = await Promise.all([import("maplibre-gl"), loadTownGeo()]);
        if (cancelled || !ref.current) return;
        geoRef.current = geo;
        const startStyle = basemap === "osm" ? OPENFREEMAP : localStyle(geo, dark, threeD);
        const isHero = variant === "hero";
        const m = new ml.Map({
          container: ref.current,
          style: startStyle,
          center: CENTER,
          zoom: isHero ? (intro && !reduceMotion ? 14.1 : 15.4) : variant === "picker" ? 16 : 15.1,
          pitch: isHero ? (intro && !reduceMotion ? 0 : 55) : threeD ? 50 : 0,
          bearing: isHero ? (intro && !reduceMotion ? -30 : 20) : 0,
          minZoom: 12.5,
          maxZoom: 19,
          maxBounds: [[-80.64, 43.48], [-80.46, 43.6]],
          attributionControl: false,
          cooperativeGestures: isHero,
          dragRotate: threeD || isHero,
          pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        });
        map = m;
        mapRef.current = m;
        m.addControl(new ml.AttributionControl({
          compact: false,
          customAttribution: basemap === "osm"
            ? '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>'
            : 'Town data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL)',
        }));
        if (variant !== "hero") m.addControl(new ml.NavigationControl({ visualizePitch: true }), "top-right");
        let fellBack = false;
        m.on("error", () => {
          if (basemap === "osm" && !fellBack && !map?.isStyleLoaded()) {
            fellBack = true;
            map?.setStyle(localStyle(geo, dark, threeD));
            setUsedBasemap("local");
          }
        });
        m.on("load", () => {
          if (cancelled) return;
          setStatus("ready");
          setUsedBasemap(basemap);
          propsRef.current.onReady?.(map!);
          if (isHero && intro && !reduceMotion) {
            map!.easeTo({ zoom: 15.5, pitch: 58, bearing: 22, duration: 3000, essential: false });
          }
        });
        // Explore: pins that would overlap collapse into a counted cluster; zooming in (or clicking it) opens it up.
        if (variant === "explore") {
          const recluster = () => {
            clusters.current.forEach((c) => c.remove());
            clusters.current = [];
            const p = propsRef.current;
            const keep = new Set([...(p.highlightIds ?? []), ...(p.selectedId ? [p.selectedId] : [])]);
            const items = [...markers.current.entries()].filter(([id]) => !id.startsWith("issue:")).map(([id, mk]) => ({ id, mk, pt: m.project(mk.getLngLat()) }));
            items.forEach((it) => { it.mk.getElement().style.display = ""; });
            if (m.getZoom() >= 16.6) return;
            const used = new Set<string>();
            for (const a of items) {
              if (used.has(a.id) || keep.has(a.id)) continue;
              const group = items.filter((b) => !used.has(b.id) && !keep.has(b.id) && Math.hypot(a.pt.x - b.pt.x, a.pt.y - b.pt.y) < 46);
              if (group.length < 2) continue;
              group.forEach((g) => { used.add(g.id); g.mk.getElement().style.display = "none"; });
              const lng = group.reduce((s, g) => s + g.mk.getLngLat().lng, 0) / group.length, lat = group.reduce((s, g) => s + g.mk.getLngLat().lat, 0) / group.length;
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "cv-cluster";
              btn.textContent = String(group.length);
              btn.setAttribute("aria-label", `${group.length} places here. Zoom in to see them.`);
              btn.addEventListener("click", (ev) => { ev.stopPropagation(); m.easeTo({ center: [lng, lat], zoom: Math.min(18, m.getZoom() + 1.4), duration: 600 }); });
              clusters.current.push(new ml.Marker({ element: btn }).setLngLat([lng, lat]).addTo(m));
            }
          };
          reclusterRef.current = recluster;
          m.on("moveend", recluster);
        }
        m.on("click", (e) => {
          const p = propsRef.current;
          if (p.variant === "picker" && p.onPin) p.onPin({ lat: e.lngLat.lat, lon: e.lngLat.lng });
        });
        // A 6 s safety net: if the style never loads (e.g. tiles blocked), use the local style.
        window.setTimeout(() => {
          if (!cancelled && map && !map.loaded() && basemap === "osm" && !fellBack) {
            fellBack = true;
            map.setStyle(localStyle(geo, dark, threeD));
            setUsedBasemap("local");
          }
        }, 6000);
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();
    const ownMarkers = markers.current;
    return () => {
      cancelled = true;
      ownMarkers.forEach((m) => m.remove());
      ownMarkers.clear();
      clusters.current.forEach((c) => c.remove());
      clusters.current = [];
      reclusterRef.current = () => undefined;
      pinMarker.current = null;
      map?.remove();
      mapRef.current = null;
    };
    // Re-create only when the base style choice changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap, threeD, variant]);

  // place markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready") return;
    let alive = true;
    import("maplibre-gl").then((ml) => {
      if (!alive) return;
      const want = new Map<string, Place>();
      (props.places ?? []).forEach((p) => p.location && want.set(p.id, p));
      markers.current.forEach((m, id) => {
        if (!want.has(id) && !id.startsWith("issue:")) {
          m.remove();
          markers.current.delete(id);
        }
      });
      const hl = new Set(props.highlightIds ?? []);
      want.forEach((p, id) => {
        let m = markers.current.get(id);
        if (!m) {
          const wrap = document.createElement("div");
          wrap.style.display = "flex";
          wrap.style.flexDirection = "column";
          wrap.style.alignItems = "center";
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "cv-marker";
          btn.dataset.cat = p.category;
          btn.setAttribute("aria-label", `${p.name} (${p.category.replace("_", " ")})`);
          btn.innerHTML = ICONS[p.category] ?? ICONS.community;
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            propsRef.current.onSelect?.(id);
          });
          wrap.appendChild(btn);
          if (props.showLabels && (p.landmark || hl.has(id))) {
            const lab = document.createElement("div");
            lab.className = "cv-label";
            lab.textContent = p.name.replace(/ \(.*\)$/, "");
            wrap.appendChild(lab);
          }
          m = new ml.Marker({ element: wrap, anchor: "top", offset: [0, -17] }).setLngLat([p.location!.lon, p.location!.lat]).addTo(map);
          markers.current.set(id, m);
        }
        const btn = m.getElement().querySelector("button")!;
        btn.classList.toggle("is-highlight", hl.has(id));
        btn.classList.toggle("is-dim", hl.size > 0 && !hl.has(id));
        btn.setAttribute("aria-pressed", String(props.selectedId === id));
      });
      reclusterRef.current();
      if (hl.size > 0) {
        const pts = [...hl].map((id) => want.get(id)?.location).filter(Boolean) as { lat: number; lon: number }[];
        if (pts.length === 1) map.flyTo({ center: [pts[0].lon, pts[0].lat], zoom: 16.5, duration: reduceMotion ? 0 : 1400 });
        else if (pts.length > 1) {
          const lons = pts.map((p) => p.lon), lats = pts.map((p) => p.lat);
          map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
            { padding: 90, maxZoom: 16.5, duration: reduceMotion ? 0 : 1400 });
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [props.places, props.highlightIds, props.selectedId, props.showLabels, status, reduceMotion]);

  // fly to selected
  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready" || !props.selectedId) return;
    const p = props.places?.find((x) => x.id === props.selectedId);
    if (p?.location) map.flyTo({ center: [p.location.lon, p.location.lat], zoom: Math.max(map.getZoom(), 16.4), duration: reduceMotion ? 0 : 1200 });
  }, [props.selectedId, props.places, status, reduceMotion]);

  // admin issues + heat layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready") return;
    let alive = true;
    import("maplibre-gl").then((ml) => {
      if (!alive) return;
      const want = new Map((props.issues ?? []).map((i) => [`issue:${i.id}`, i]));
      markers.current.forEach((m, id) => {
        if (id.startsWith("issue:") && !want.has(id)) {
          m.remove();
          markers.current.delete(id);
        }
      });
      want.forEach((i, key) => {
        let m = markers.current.get(key);
        if (!m) {
          const el = document.createElement("button");
          el.type = "button";
          el.className = "cv-issue";
          el.addEventListener("click", (ev) => {
            ev.stopPropagation();
            propsRef.current.onSelect?.(i.id);
          });
          // anything that appears after the first batch arrived live: it drops in with a ring
          if (issuesPrimed.current && !reduceMotion) {
            el.classList.add("is-new");
            window.setTimeout(() => el.classList.remove("is-new"), 5000);
          }
          m = new ml.Marker({ element: el }).setLngLat([i.lon, i.lat]).addTo(map);
          markers.current.set(key, m);
        }
        const el = m.getElement();
        el.style.background = STATUS_COLOR[i.status] ?? "#999";
        el.setAttribute("aria-label", i.label);
        el.style.outline = props.selectedId === i.id ? "3px solid #fff" : "";
      });
      // the first non-empty batch is the existing queue; only what comes after it is "new"
      if ((props.issues?.length ?? 0) > 0 || performance.now() - mountedAt.current > 5000) issuesPrimed.current = true;
      const data: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: (props.heatCells ?? []).map((c) => ({ type: "Feature", properties: { count: c.count }, geometry: { type: "Point", coordinates: [c.lon, c.lat] } })),
      };
      const src = map.getSource("heat") as { setData?: (d: GeoJSON.FeatureCollection) => void } | undefined;
      if (src?.setData) src.setData(data);
      else if (props.heatCells && map.isStyleLoaded()) {
        map.addSource("heat", { type: "geojson", data });
        map.addLayer({ id: "heat", type: "circle", source: "heat", paint: {
          "circle-radius": ["interpolate", ["linear"], ["get", "count"], 1, 22, 5, 46],
          "circle-color": "#F5B95F", "circle-opacity": 0.16, "circle-stroke-color": "#F5B95F", "circle-stroke-width": 1, "circle-stroke-opacity": 0.5,
        } }, map.getLayer("building") ? "building" : undefined);
      }
    });
    return () => {
      alive = false;
    };
  }, [props.issues, props.heatCells, props.selectedId, status, reduceMotion]);

  // picker pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready" || variant !== "picker") return;
    import("maplibre-gl").then((ml) => {
      if (!props.pin) {
        pinMarker.current?.remove();
        pinMarker.current = null;
        return;
      }
      if (!pinMarker.current) {
        pinMarker.current = new ml.Marker({ color: "#164E45", draggable: !!propsRef.current.onPin }).setLngLat([props.pin.lon, props.pin.lat]).addTo(map);
        pinMarker.current.on("dragend", () => {
          const ll = pinMarker.current!.getLngLat();
          propsRef.current.onPin?.({ lat: ll.lat, lon: ll.lng });
        });
      } else pinMarker.current.setLngLat([props.pin.lon, props.pin.lat]);
    });
  }, [props.pin, status, variant]);

  if (status === "nowebgl" || status === "error") {
    return (
      <div className={`grid place-items-center bg-sand text-center p-6 ${className ?? ""}`} role="img" aria-label={ariaLabel}>
        <div className="max-w-sm">
          <p className="font-semibold">Interactive map unavailable on this device</p>
          <p className="text-sm text-ink-muted mt-1">WebGL is not available. Every place on the map is also in the list view.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative ${className ?? ""}`}>
      {/* Inline style: maplibre-gl.css sets .maplibregl-map{position:relative}, which beats layered Tailwind utilities. */}
      <div ref={ref} style={{ position: "absolute", inset: 0 }} role="region" aria-label={ariaLabel} />
      {status === "loading" && (
        <div className="absolute inset-0 grid place-items-center bg-sand/60 text-sm text-ink-muted" aria-live="polite">Loading map…</div>
      )}
      {basemap === "osm" && usedBasemap === "local" && status === "ready" && (
        <div className="absolute left-3 top-3 rounded-lg bg-paper/95 px-3 py-1.5 text-xs shadow">Online basemap unavailable - showing offline town map</div>
      )}
    </div>
  );
}
