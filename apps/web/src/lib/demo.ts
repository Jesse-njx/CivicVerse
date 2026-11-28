import { PANE } from "./api";

/**
 * Guided Live demo: each pane reports REAL events (an API call succeeded, a live update arrived)
 * to the coach in the parent page. Messages are same-origin only and carry IDs and statuses, nothing else.
 * Outside the Live demo view this is a no-op.
 */
export type DemoSignal =
  | { type: "session"; persona: string | null }
  | { type: "route"; path: string }
  | { type: "live"; mode: string }
  | { type: "upload" }
  | { type: "report_step"; step: number }
  | { type: "issue_created"; id: string; ref: string }
  | { type: "ticket_opened"; id: string; ref: string }
  | { type: "transition"; id: string; ref: string; status: string }
  | { type: "live_event"; kind?: string; issue_id?: string; ref?: string; status?: string }
  | { type: "concierge"; engine: string };

export const DEMO_MSG = "civicverse-demo";

export function demoSignal(sig: DemoSignal) {
  if (!PANE || typeof window === "undefined" || window.parent === window) return;
  window.parent.postMessage({ source: DEMO_MSG, pane: PANE, at: Date.now(), ...sig }, window.location.origin);
}
