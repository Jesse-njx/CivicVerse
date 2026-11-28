/** Same-origin API client. The frontend never hardcodes a backend host: /api is proxied by Vite / the reverse proxy. */

export const TOWN = "st-jacobs";

export class ApiError extends Error {
  status: number;
  code: string;
  detail: string;
  body: Record<string, unknown>;
  retryAfter?: number;
  constructor(status: number, body: Record<string, unknown>, retryAfter?: number) {
    super(String(body.detail ?? body.title ?? `HTTP ${status}`));
    this.status = status;
    this.code = String(body.code ?? "error");
    this.detail = String(body.detail ?? "Something went wrong.");
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

/**
 * Live demo pane. The split-screen Live demo view loads the app twice in same-origin iframes named
 * "cv-pane-left" / "cv-pane-right". Each pane sends X-CV-Pane on every request, and the server keeps a
 * separate session cookie pair per pane (cv_session__left, cv_csrf__left, ...), validated like any session.
 * Outside the Live demo view PANE is null and nothing changes.
 */
export const PANE: "left" | "right" | null = (() => {
  if (typeof window === "undefined") return null;
  const m = /^cv-pane-(left|right)$/.exec(window.name || "");
  return m ? (m[1] as "left" | "right") : null;
})();

/** For URLs the browser fetches without our headers (img src, EventSource, new tabs). */
export function paneUrl(url: string): string {
  if (!PANE) return url;
  return url + (url.includes("?") ? "&" : "?") + `pane=${PANE}`;
}

export function paneHeaders(pane: string | null = PANE): Record<string, string> {
  return pane ? { "X-CV-Pane": pane } : {};
}

export function csrfToken(pane: string | null = PANE): string | null {
  const name = pane ? `cv_csrf__${pane}` : "cv_csrf";
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

export async function api<T>(path: string, opts: RequestInit & { json?: unknown; idempotencyKey?: string } = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  const method = (opts.method ?? (opts.json !== undefined ? "POST" : "GET")).toUpperCase();
  let body = opts.body;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }
  if (method !== "GET" && method !== "HEAD") {
    const t = csrfToken();
    if (t && !headers.has("X-CSRF-Token")) headers.set("X-CSRF-Token", t);
  }
  if (opts.idempotencyKey) headers.set("Idempotency-Key", opts.idempotencyKey);
  if (PANE && !headers.has("X-CV-Pane")) headers.set("X-CV-Pane", PANE);
  const res = await fetch(path, { ...opts, method, headers, body, credentials: "same-origin" });
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get("content-type") ?? "";
  const data = ct.includes("json") ? await res.json() : await res.text();
  if (!res.ok) {
    const ra = res.headers.get("retry-after");
    throw new ApiError(res.status, typeof data === "object" && data ? data : { detail: String(data) }, ra ? Number(ra) : undefined);
  }
  return data as T;
}

/** Upload with progress (fetch has no upload progress in browsers yet). */
export function uploadWithProgress<T>(path: string, form: FormData, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    xhr.withCredentials = true;
    const t = csrfToken();
    if (t) xhr.setRequestHeader("X-CSRF-Token", t);
    if (PANE) xhr.setRequestHeader("X-CV-Pane", PANE);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = { detail: "Upload failed." };
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new ApiError(xhr.status, data));
    };
    xhr.onerror = () => reject(new ApiError(0, { detail: "Network error during upload.", code: "network" }));
    xhr.send(form);
  });
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return "Please choose a sample role to sign in first.";
    if (e.status === 429) return `Too many requests. Please wait ${e.retryAfter ?? 10} seconds and try again.`;
    return e.detail;
  }
  return "Network problem. Please check your connection and try again.";
}

// ---------------------------------------------------------------- types

export interface SourceRef {
  key: string;
  title: string;
  url: string | null;
  publisher: string;
  license: string;
  retrieved_at: string;
  verification_status: "verified" | "community_data" | "sample" | string;
}
export interface Photo {
  file: string;
  small: string;
  title: string;
  author: string;
  license: string;
  license_url: string;
  source_page: string;
}
export interface Place {
  id: string;
  name: string;
  category: string;
  description: string;
  location: { lat: number; lon: number } | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  landmark: boolean;
  accessibility: { wheelchair?: string; source?: string } | null;
  hours: { osm_opening_hours: string; source: string } | null;
  photo: Photo | null;
  osm_id: string | null;
  source: SourceRef | null;
  updated_at: string;
  distance_m?: number;
  business_category?: string;
  place_id?: string;
}
export interface Service {
  id: string;
  title: string;
  category: string;
  summary: string;
  official_url: string | null;
  place_id: string | null;
  source: SourceRef | null;
  updated_at: string;
  body?: {
    steps: string[];
    contacts: { label: string; value: string }[];
    fees: { label: string; value: string }[] | null;
    applies_to: string | null;
  };
  related_sources?: SourceRef[];
}
export interface EventItem {
  id: string;
  title: string;
  description: string;
  kind: "listed_official" | "sample";
  is_sample: boolean;
  category: string;
  start_at: string;
  end_at: string | null;
  start_local: string;
  end_local: string | null;
  timezone: string;
  organizer: string | null;
  registration_url: string | null;
  accessibility_note: string | null;
  event_status: "scheduled" | "updated" | "cancelled";
  venue: { id: string; name: string; location: { lat: number; lon: number } | null; photo: Photo | null } | null;
  source: SourceRef | null;
}
export interface Announcement {
  id: string;
  title: string;
  body: string;
  severity: string;
  starts_at: string | null;
  expires_at: string | null;
  is_sample: boolean;
  source: SourceRef | null;
}
export interface Town {
  id: string;
  slug: string;
  name: string;
  parent_municipality: string;
  timezone: string;
  bounds: [number, number, number, number];
  center: [number, number];
  demo_notice: string;
  demo_calendar: { today: string; weekend_start: string; weekend_end: string; note: string };
  counts: Record<string, number>;
}
export interface SessionInfo {
  authenticated: boolean;
  user: { id: string; display_name: string; persona: string; is_demo: boolean } | null;
  memberships: { town_id: string; town_slug: string; role: "resident" | "staff" | "admin" }[];
}
export type IssueStatus = "submitted" | "acknowledged" | "assigned" | "in_progress" | "resolved" | "closed";
export interface Issue {
  id: string;
  public_ref: string;
  category: string;
  suggested_category: string | null;
  suggested_priority: string | null;
  suggestion: Record<string, string> | null;
  priority: string | null;
  description: string;
  location: { lat: number; lon: number; source: string };
  status: IssueStatus;
  status_label: string;
  version: number;
  allowed_next: IssueStatus[];
  owner_can_edit: boolean;
  assigned_staff: { id: string; display_name: string } | null;
  attachments: { id: string; mime: string; width: number; height: number; url: string; redaction_status: string }[];
  created_at: string;
  updated_at: string;
  reporter?: { display_name: string };
}
export interface TimelineItem {
  id: string;
  kind: "status" | "assign" | "note";
  old_state: string | null;
  new_state: string;
  reason: string | null;
  actor: string;
  actor_role: string;
  ts: string;
}
export interface Citation {
  record_id: string;
  record_type: "place" | "service" | "event" | "business" | "announcement";
  title: string;
  category: string;
  excerpt: string;
  source_url: string | null;
  updated_at: string | null;
  venue_id?: string;
  kind?: string;
  event_status?: string;
}
export interface ConciergeAction {
  tool: string;
  args: Record<string, unknown>;
  label: string;
}
export interface ConciergeReply {
  emergency: boolean;
  mode: "rules" | "live";
  ai_status: string | null;
  notice: string | null;
  answer: string;
  citations: Citation[];
  cards: Citation[];
  action: ConciergeAction | null;
  grounded: boolean;
  demo_calendar?: { today: string; weekend: string };
  answered_by?: AnsweredBy;
  ai_attempts?: AIAttempt[];
  ai_note?: string | null;
}
/** Who produced an answer. `model` is the id the provider reported in its response, not the one requested. */
export interface AnsweredBy {
  kind: "primary" | "fallback" | "rules";
  model: string | null;
}
export interface AIAttempt {
  role: "primary" | "fallback";
  requested_model: string;
  error: string;
}
export interface Capabilities {
  ai: {
    available: boolean;
    model: string | null;
    interactive_timeout_seconds?: number;
    fallback_provider?: { configured: boolean; model: string | null };
    /** Server-side reachability probe of the model endpoint; absent when the probe is off. */
    endpoint_probe?: { ok: boolean | null; latency_ms?: number | null; checked_at?: number | null } | null;
  };
  vision: { available: boolean; reason: string };
}
