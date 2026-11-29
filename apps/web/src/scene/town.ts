/**
 * St. Jacobs as a low-poly diorama. Geometry comes from the bundled OpenStreetMap extract (the same
 * basemap.geojson the 2D map draws): building footprints are extruded, roads and the river are ribbons,
 * parks get trees. Landmark pins are the published places; ticket pins are real requests. Building heights
 * are illustrative unless OSM carries a mapped height (those are tinted amber), exactly as in the 2D miniature.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface TownPlace { id: string; name: string; lat: number; lon: number; landmark: boolean; category: string }
export interface TownIssue { id: string; lat: number; lon: number; status: string; label: string }
export interface TownStop { lon: number; lat: number; dist: number; az: number; pitch: number }
export type TownPick = { kind: "place" | "issue"; id: string } | null;

const LON0 = -80.5536, LAT0 = 43.5392;
const S = 0.1; // scene units per metre
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180) * S, KZ = 110540 * S;
export const project = (lon: number, lat: number): [number, number] => [(lon - LON0) * KX, -(lat - LAT0) * KZ];

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
function rnd(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
const STATUS_COLOR: Record<string, number> = { submitted: 0xe9742b, acknowledged: 0xe8b23a, assigned: 0x2189b0, in_progress: 0x176a8a, resolved: 0x3e8d5a, closed: 0x8a938c };

type Ring = number[][];
const ringXZ = (ring: Ring) => ring.map(([lon, lat]) => project(lon, lat));

function ribbon(out: number[], pts: [number, number][], width: number, y: number) {
  const h = width / 2;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const nx = (-dz / len) * h, nz = (dx / len) * h;
    // slightly over-long quads hide the joints
    const ex = (dx / len) * h * 0.6, ez = (dz / len) * h * 0.6;
    const a = [x1 - ex + nx, y, z1 - ez + nz], b = [x1 - ex - nx, y, z1 - ez - nz], c = [x2 + ex + nx, y, z2 + ez + nz], d = [x2 + ex - nx, y, z2 + ez - nz];
    out.push(...a, ...c, ...b, ...b, ...c, ...d);
  }
}
function flatMesh(tris: number[], color: number, opts: { shininess?: number } = {}) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(tris, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, opts.shininess ? new THREE.MeshPhongMaterial({ color, shininess: opts.shininess, specular: 0xfff0d0 }) : new THREE.MeshLambertMaterial({ color }));
  m.receiveShadow = true;
  return m;
}
function paint(g: THREE.BufferGeometry, color: THREE.Color) {
  const n = g.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = color.r; arr[i * 3 + 1] = color.g; arr[i * 3 + 2] = color.b; }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}
function inPoly(x: number, z: number, poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function labelSprite(text: string): THREE.Sprite {
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const font = "600 30px 'Fraunces Variable', Georgia, serif";
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 36;
  c.width = w; c.height = 56;
  g.font = font;
  g.fillStyle = "rgba(250,246,238,0.96)";
  g.beginPath(); g.roundRect(1, 1, w - 2, 54, 27); g.fill();
  g.strokeStyle = "rgba(30,43,34,0.18)"; g.lineWidth = 2; g.stroke();
  g.fillStyle = "#1E2B22";
  g.fillText(text, 18, 38);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, sizeAttenuation: false }));
  s.scale.set((w / 56) * 0.042, 0.042, 1);
  s.center.set(0.5, 0);
  s.renderOrder = 20;
  return s;
}
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,196,96,0.95)"); gr.addColorStop(0.4, "rgba(255,170,60,0.35)"); gr.addColorStop(1, "rgba(255,170,60,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// day cycle keyframes: morning, noon, golden hour, dusk
const DAY = [
  { t: 0, sun: 0xffe2b8, int: 1.7, sky: 0xcfe6f5, ground: 0xe4d8b8, hemi: 0.75, top: "#BBD9EE", mid: "#E9EEE3", low: "#FAF1DC", fog: 0xf1ecdd, el: 0.34, az: 1.9 },
  { t: 0.45, sun: 0xfffaf0, int: 2.5, sky: 0xbfe0f7, ground: 0xe8e0c8, hemi: 0.95, top: "#9FCFF0", mid: "#D9ECF4", low: "#F6F3E6", fog: 0xecf1ec, el: 1.15, az: 0.4 },
  { t: 0.8, sun: 0xffb866, int: 2.3, sky: 0xf6cfa0, ground: 0xc9a98a, hemi: 0.7, top: "#E9B77E", mid: "#F7D7A6", low: "#FBEBD0", fog: 0xf7dfbb, el: 0.36, az: -1.25 },
  { t: 1, sun: 0xff7e4a, int: 1.5, sky: 0xd99a8e, ground: 0x6f5d73, hemi: 0.55, top: "#7B6A9A", mid: "#E58E66", low: "#F9C98E", fog: 0xe2a57f, el: 0.13, az: -1.7 },
];
const mixHex = (a: string, b: string, f: number) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), f).getHexString();

export function createTown(host: HTMLElement, geo: GeoJSON.FeatureCollection, opts: { reduced?: boolean; onPick?: (p: TownPick) => void; onHover?: (p: TownPick) => void }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  let pr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pr);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const el = renderer.domElement;
  el.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y";
  host.appendChild(el);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xf7dfbb, 220, 760);
  const camera = new THREE.PerspectiveCamera(38, 1, 1, 1600);

  // ---------------- static town ----------------
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 48).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xdfe3bf }));
  ground.receiveShadow = true;
  scene.add(ground);
  // low rolling hills on the horizon
  const hillR = rnd(7);
  const hills: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + hillR() * 0.2, r = 330 + hillR() * 260, s = 50 + hillR() * 80;
    hills.push(new THREE.IcosahedronGeometry(1, 1).scale(s * 1.6, s * 0.32, s).rotateY(hillR() * 3).translate(Math.cos(a) * r, -2, Math.sin(a) * r));
  }
  const hillMesh = new THREE.Mesh(mergeGeometries(hills), new THREE.MeshLambertMaterial({ color: 0xc9d6a6, flatShading: true }));
  scene.add(hillMesh);

  const greens: number[] = [], waters: number[] = [], streams: number[] = [], roads: number[] = [], majors: number[] = [], paths: number[] = [], rails: number[] = [];
  const parks: [number, number][][] = [];
  const bGeos: THREE.BufferGeometry[] = [];
  const roofCols = [0xb5573a, 0x9c4a34, 0x7a5a48, 0x5f6b6a, 0xa8643f];
  const wallCols = [0xf6ecd9, 0xefe2cb, 0xf9f1e2, 0xe9dcc6, 0xf3e6d0];
  const R = rnd(42);
  const fillPoly = (out: number[], ring: [number, number][], y: number) => {
    const shape = ring.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(shape, [])) {
      // wind so the face points up
      out.push(shape[a].x, y, shape[a].y, shape[c].x, y, shape[c].y, shape[b].x, y, shape[b].y);
    }
  };
  for (const f of geo.features) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const g = f.geometry;
    if (g.type === "Polygon") {
      const ring = ringXZ(g.coordinates[0] as Ring);
      if (ring.length < 4) continue;
      if (Math.hypot(ring[0][0], ring[0][1]) > 420) continue;
      if (p.layer === "green") { fillPoly(greens, ring, 0.03); parks.push(ring); }
      else if (p.layer === "water") fillPoly(waters, ring, 0.05);
      else if (p.layer === "building") {
        const kind = String(p.kind ?? "yes");
        const mapped = typeof p.height_m === "number";
        const hM = mapped ? (p.height_m as number) : kind === "church" ? 13 : ["retail", "commercial", "industrial", "warehouse", "public", "school", "manufacture", "office"].includes(kind) ? 8 : 5.5;
        const h = hM * S * 1.5; // gently exaggerated, like a model railway
        const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
        const body = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2);
        const wall = new THREE.Color(mapped ? 0xf2c279 : wallCols[Math.floor(R() * wallCols.length)]);
        bGeos.push(paint(body.toNonIndexed(), wall));
        // a simple hip roof aligned with the footprint's longest edge
        let best = 0, ang = 0;
        for (let i = 0; i < ring.length - 1; i++) {
          const dx = ring[i + 1][0] - ring[i][0], dz = ring[i + 1][1] - ring[i][1], l = Math.hypot(dx, dz);
          if (l > best) { best = l; ang = Math.atan2(dz, dx); }
        }
        const cs = Math.cos(-ang), sn = Math.sin(-ang);
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const [x, z] of ring) { const u = x * cs - z * sn, v = x * sn + z * cs; x0 = Math.min(x0, u); x1 = Math.max(x1, u); z0 = Math.min(z0, v); z1 = Math.max(z1, v); }
        const w = x1 - x0, d = z1 - z0;
        if (w < 6 && d < 6 && ring.length <= 9) {
          const cu = (x0 + x1) / 2, cv = (z0 + z1) / 2;
          const cx = cu * Math.cos(ang) - cv * Math.sin(ang), cz = cu * Math.sin(ang) + cv * Math.cos(ang);
          const rh = Math.min(w, d) * 0.42;
          const roof = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).scale(w * 1.06, rh, d * 1.06).rotateY(-ang).translate(cx, h + rh / 2, cz);
          bGeos.push(paint(roof.toNonIndexed(), new THREE.Color(kind === "church" ? 0x5f6b6a : roofCols[Math.floor(R() * roofCols.length)])));
        }
      }
    } else if (g.type === "LineString") {
      const pts = ringXZ(g.coordinates as Ring);
      if (Math.hypot(pts[0][0], pts[0][1]) > 520) continue;
      if (p.layer === "waterway") ribbon(streams, pts, 1.4, 0.05);
      else if (p.layer === "rail") ribbon(rails, pts, 0.28, 0.07);
      else if (p.layer === "road") {
        if (p.cls === "path") ribbon(paths, pts, 0.22, 0.06);
        else if (p.cls === "major") ribbon(majors, pts, 1.25, 0.09);
        else ribbon(roads, pts, p.cls === "medium" ? 0.95 : 0.7, 0.08);
      }
    }
  }
  scene.add(flatMesh(greens, 0xbcd49a), flatMesh(waters, 0x7fbcd4, { shininess: 90 }), flatMesh(streams, 0x7fbcd4, { shininess: 90 }),
    flatMesh(paths, 0xe6dcc2), flatMesh(roads, 0xfdf8ec), flatMesh(majors, 0xf7deaf), flatMesh(rails, 0x8f8672));
  if (bGeos.length) {
    const buildings = new THREE.Mesh(mergeGeometries(bGeos.map((g) => { g.deleteAttribute("uv"); g.computeVertexNormals(); return g; })), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    buildings.castShadow = true;
    buildings.receiveShadow = true;
    scene.add(buildings);
  }
  // trees in the parks (instanced)
  const treeSpots: [number, number, number][] = [];
  for (const ring of parks) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const want = Math.min(26, Math.ceil(((x1 - x0) * (z1 - z0)) / 55));
    for (let i = 0, tries = 0; i < want && tries < want * 6 && treeSpots.length < 620; tries++) {
      const x = x0 + R() * (x1 - x0), z = z0 + R() * (z1 - z0);
      if (inPoly(x, z, ring)) { treeSpots.push([x, z, 0.7 + R() * 0.7]); i++; }
    }
  }
  const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(0.62, 1.9, 6).translate(0, 1.15, 0), new THREE.MeshLambertMaterial({ flatShading: true }), treeSpots.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  treeSpots.forEach(([x, z, s], i) => {
    m4.makeScale(s, s, s).setPosition(x, 0, z);
    trees.setMatrixAt(i, m4);
    trees.setColorAt(i, col.setHSL(0.27 + R() * 0.06, 0.38, 0.3 + R() * 0.12));
  });
  trees.castShadow = true;
  scene.add(trees);

  // ---------------- light ----------------
  const hemi = new THREE.HemisphereLight(0xf6cfa0, 0xc9a98a, 0.7);
  const sun = new THREE.DirectionalLight(0xffb866, 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  const sc = sun.shadow.camera;
  sc.left = -110; sc.right = 110; sc.top = 110; sc.bottom = -110; sc.near = 10; sc.far = 700;
  scene.add(hemi, sun, sun.target);
  let day = 0.8;
  const applyDay = () => {
    let i = 0;
    while (i < DAY.length - 2 && day > DAY[i + 1].t) i++;
    const a = DAY[i], b = DAY[i + 1], f = clamp((day - a.t) / (b.t - a.t));
    sun.color.set(a.sun).lerp(new THREE.Color(b.sun), f);
    sun.intensity = a.int + (b.int - a.int) * f;
    hemi.color.set(a.sky).lerp(new THREE.Color(b.sky), f);
    hemi.groundColor.set(a.ground).lerp(new THREE.Color(b.ground), f);
    hemi.intensity = a.hemi + (b.hemi - a.hemi) * f;
    (scene.fog as THREE.Fog).color.set(a.fog).lerp(new THREE.Color(b.fog), f);
    host.style.background = `linear-gradient(180deg, ${mixHex(a.top, b.top, f)} 0%, ${mixHex(a.mid, b.mid, f)} 46%, ${mixHex(a.low, b.low, f)} 100%)`;
    sunDir.set(Math.sin(a.az + (b.az - a.az) * f), Math.tan(a.el + (b.el - a.el) * f), Math.cos(a.az + (b.az - a.az) * f)).normalize();
  };
  const sunDir = new THREE.Vector3();
  applyDay();

  // ---------------- pins ----------------
  const glowTex = glowTexture();
  const pinGroup = new THREE.Group();
  scene.add(pinGroup);
  interface PlacePin { id: string; group: THREE.Group; label: THREE.Sprite | null; head: THREE.Mesh; x: number; z: number; landmark: boolean }
  interface IssuePin { id: string; group: THREE.Group; head: THREE.Mesh; ring: THREE.Mesh; born: number; x: number; z: number; status: string }
  let placePins: PlacePin[] = [];
  let issuePins = new Map<string, IssuePin>();
  const headGeo = new THREE.SphereGeometry(0.62, 12, 10);
  const stemGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 5).translate(0, 0.5, 0);
  const dropGeo = new THREE.ConeGeometry(0.55, 1.5, 8).rotateX(Math.PI).translate(0, 0.75, 0);
  const ringGeo = new THREE.RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2);
  let hoverId: string | null = null, selectedId: string | null = null;

  function setPlaces(list: TownPlace[]) {
    placePins.forEach((p) => { pinGroup.remove(p.group); p.label?.material.map?.dispose(); p.label?.material.dispose(); });
    placePins = list.map((pl) => {
      const [x, z] = project(pl.lon, pl.lat);
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      const hgt = pl.landmark ? 5.2 : 2.4;
      const stem = new THREE.Mesh(stemGeo, new THREE.MeshBasicMaterial({ color: 0x9a5b12 }));
      stem.scale.y = hgt;
      const head = new THREE.Mesh(headGeo, new THREE.MeshStandardMaterial({ color: 0xf2a53a, emissive: 0xf08a1a, emissiveIntensity: 0.9, roughness: 0.4 }));
      head.position.y = hgt;
      head.scale.setScalar(pl.landmark ? 1 : 0.5);
      head.userData.pick = { kind: "place", id: pl.id };
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.position.y = hgt;
      glow.scale.setScalar(pl.landmark ? 5 : 2.2);
      group.add(stem, head, glow);
      let label: THREE.Sprite | null = null;
      if (pl.landmark) {
        label = labelSprite(pl.name.replace(/ \(.*\)$/, ""));
        label.position.y = hgt + 1.1;
        group.add(label);
      }
      pinGroup.add(group);
      return { id: pl.id, group, label, head, x, z, landmark: pl.landmark };
    });
  }

  let issuesPrimed = false;
  const createdAt = performance.now();
  /** New ids (after the first call) drop from the sky; that is the live event arriving. */
  function setIssues(list: TownIssue[]) {
    const now = performance.now();
    const next = new Map<string, IssuePin>();
    for (const it of list) {
      let pin = issuePins.get(it.id);
      if (!pin) {
        const [x, z] = project(it.lon, it.lat);
        const group = new THREE.Group();
        group.position.set(x, 0, z);
        const head = new THREE.Mesh(dropGeo, new THREE.MeshStandardMaterial({ color: STATUS_COLOR[it.status] ?? 0xe9742b, roughness: 0.5 }));
        head.castShadow = true;
        head.scale.setScalar(1.5);
        head.userData.pick = { kind: "issue", id: it.id };
        const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xf2a53a, transparent: true, opacity: 0, depthWrite: false }));
        ring.position.y = 0.15;
        group.add(head, ring);
        pinGroup.add(group);
        pin = { id: it.id, group, head, ring, born: issuesPrimed && !opts.reduced ? now : -1e9, x, z, status: it.status };
      } else if (pin.status !== it.status) {
        pin.status = it.status;
        (pin.head.material as THREE.MeshStandardMaterial).color.set(STATUS_COLOR[it.status] ?? 0xe9742b);
        pin.born = Math.max(pin.born, now - 900); // a status change pulses the ring again without re-dropping
      }
      next.set(it.id, pin);
    }
    issuePins.forEach((p, id) => { if (!next.has(id)) pinGroup.remove(p.group); });
    issuePins = next;
    if (list.length > 0 || now - createdAt > 5000) issuesPrimed = true; // the first non-empty batch is the existing queue
  }

  // ---------------- camera rig ----------------
  interface Pose { x: number; z: number; dist: number; az: number; pitch: number }
  let stops: Pose[] = [{ x: 0, z: 0, dist: 190, az: 0.5, pitch: 0.72 }];
  let progress = 0;
  let focus: Pose | null = null;
  let azOff = 0, azVel = 0, zoomMul = 1;
  const cur: Pose = { ...stops[0] };
  let primed = false;
  const poseAt = (p: number): Pose => {
    const x = clamp(p) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = smooth(clamp(x - i));
    if (stops.length === 1) return stops[0];
    const a = stops[i], b = stops[i + 1];
    // rise a little mid-flight so the hop between stops reads as a flight, not a slide
    const lift = Math.sin(f * Math.PI) * Math.hypot(b.x - a.x, b.z - a.z) * 0.22;
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, dist: a.dist + (b.dist - a.dist) * f + lift, az: a.az + (b.az - a.az) * f, pitch: a.pitch + (b.pitch - a.pitch) * f };
  };

  // ---------------- picking ----------------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pickAt = (cx: number, cy: number): TownPick => {
    const r = el.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const heads = [...placePins.map((p) => p.head), ...[...issuePins.values()].map((p) => p.head)];
    // generous hit area: pins are small on screen
    let best: TownPick = null, bd = 0.045;
    const v = new THREE.Vector3();
    for (const h of heads) {
      h.getWorldPosition(v).project(camera);
      if (v.z > 1) continue;
      const d = Math.hypot(v.x - ndc.x, (v.y - ndc.y) * (r.height / r.width));
      if (d < bd) { bd = d; best = h.userData.pick as TownPick; }
    }
    return best;
  };
  let downAt: { x: number; y: number; moved: boolean } | null = null;
  const onDown = (e: PointerEvent) => { downAt = { x: e.clientX, y: e.clientY, moved: false }; };
  const onMove = (e: PointerEvent) => {
    if (downAt) {
      const dx = e.clientX - downAt.x;
      if (Math.abs(dx) > 3) downAt.moved = true;
      if (downAt.moved) { azVel = -dx * 0.005; azOff += azVel; downAt.x = e.clientX; }
      return;
    }
    if (e.target !== el) return;
    const p = pickAt(e.clientX, e.clientY);
    const id = p ? p.id : null;
    if (id !== hoverId) { hoverId = id; el.style.cursor = p ? "pointer" : "grab"; opts.onHover?.(p); }
  };
  const onUp = (e: PointerEvent) => {
    const d = downAt;
    downAt = null;
    if (d && !d.moved && e.target === el) opts.onPick?.(pickAt(e.clientX, e.clientY));
  };
  el.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  el.style.cursor = "grab";

  // ---------------- loop ----------------
  let w = 1, h = 1, shift = 0;
  const resize = () => {
    w = host.clientWidth || 1; h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // slide the vanishing point sideways so the subject sits clear of the copy column
    if (shift) camera.setViewOffset(w, h, -w * shift, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();
  let visible = true;
  const io = new IntersectionObserver((es) => { visible = es[0]?.isIntersecting ?? true; });
  io.observe(host);

  let raf = 0, last = performance.now(), frames = 0, fpsT = last, fps = 60, slow = 0, low = false, stopped = false, rendered = 0;
  const tgt = new THREE.Vector3();
  const tick = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!visible || document.hidden) return;
    frames++;
    if (now - fpsT >= 1000) {
      fps = (frames * 1000) / (now - fpsT); frames = 0; fpsT = now;
      slow = fps < 30 && fps > 6 ? slow + 1 : 0; // under ~6 fps the tab is throttled in the background, not struggling
      if (slow >= 3 && !low) { low = true; pr = 1; renderer.setPixelRatio(1); sun.shadow.mapSize.set(1024, 1024); sun.shadow.map?.dispose(); sun.shadow.map = null; resize(); }
    }
    const want = focus ?? poseAt(progress);
    const k = opts.reduced || !primed ? 1 : Math.min(1, dt * 3.2);
    primed = true;
    cur.x += (want.x - cur.x) * k; cur.z += (want.z - cur.z) * k;
    cur.dist += (want.dist * zoomMul - cur.dist) * k; cur.az += (want.az - cur.az) * k; cur.pitch += (want.pitch - cur.pitch) * k;
    if (!downAt) { azVel *= 0.93; azOff += azVel; }
    const az = cur.az + azOff + (opts.reduced ? 0 : Math.sin(now / 9000) * 0.035);
    const cp = Math.cos(cur.pitch), sp = Math.sin(cur.pitch);
    tgt.set(cur.x, 0, cur.z);
    camera.position.set(cur.x + Math.sin(az) * cp * cur.dist, sp * cur.dist, cur.z + Math.cos(az) * cp * cur.dist);
    camera.lookAt(tgt);
    sun.target.position.copy(tgt);
    sun.position.copy(tgt).addScaledVector(sunDir, 260);
    const span = clamp(cur.dist * 0.75, 45, 150);
    if (Math.abs(sc.right - span) > 4) { sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span; sc.updateProjectionMatrix(); }

    const t = now / 1000;
    for (const p of placePins) {
      const on = p.id === hoverId || p.id === selectedId;
      const s = (p.landmark ? 1 : 0.5) * (on ? 1.5 : 1 + Math.sin(t * 2 + p.x) * 0.06);
      p.head.scale.setScalar(s);
      if (p.label) p.label.material.opacity = on ? 1 : clamp((230 - cur.dist) / 70);
    }
    issuePins.forEach((p) => {
      const age = (now - p.born) / 1000;
      // falls for 0.55 s, then one bounce
      let y = 0;
      if (age < 0.55) y = 60 * (1 - (age / 0.55) ** 2);
      else if (age < 1.05) y = Math.sin(((age - 0.55) / 0.5) * Math.PI) * 2.2;
      p.head.position.y = y;
      const ra = clamp((age - 0.55) / 1.6);
      const mat = p.ring.material as THREE.MeshBasicMaterial;
      if (age > 0.55 && ra < 1) { p.ring.scale.setScalar(1 + ra * 16); mat.opacity = (1 - ra) * 0.9; } else mat.opacity = 0;
      const on = p.id === hoverId || p.id === selectedId;
      p.head.scale.setScalar(on ? 2.1 : 1.5);
    });
    renderer.render(scene, camera);
    rendered++;
  };
  raf = requestAnimationFrame(tick);

  const toPose = (s: TownStop): Pose => { const [x, z] = project(s.lon, s.lat); return { x, z, dist: s.dist, az: s.az, pitch: s.pitch }; };
  return {
    setPlaces,
    setIssues,
    setShift(f: number) { if (f !== shift) { shift = f; resize(); } },
    setStops(list: TownStop[]) { if (list.length) stops = list.map(toPose); },
    setProgress(p: number) { if (Math.abs(p - progress) > 0.004 && focus) { focus = null; selectedId = null; } progress = clamp(p); },
    setDay(t: number) { day = clamp(t); applyDay(); },
    select(id: string | null, at?: { lon: number; lat: number }) {
      selectedId = id;
      if (id && at) { const [x, z] = project(at.lon, at.lat); focus = { x, z, dist: 62, az: cur.az + 0.5, pitch: 0.6 }; } else focus = null;
    },
    orbit(d: number) { azOff += d; },
    zoom(f: number) { zoomMul = clamp(zoomMul * f, 0.45, 1.8); },
    stats: () => ({ fps: Math.round(fps), low, pixelRatio: pr, places: placePins.length, issues: issuePins.size, rendered, triangles: renderer.info.render.triangles }),
    dispose() {
      stopped = true;
      cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
      });
      renderer.dispose();
      el.remove();
    },
  };
}
export type Town = ReturnType<typeof createTown>;
