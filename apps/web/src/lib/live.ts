import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { STATUS_LABEL } from "./format";
import { paneUrl } from "./api";
import { demoSignal } from "./demo";

export interface LiveEvent {
  type: string;
  kind?: string;
  issue_id?: string;
  public_ref?: string;
  status?: string;
  category?: string;
  version?: number;
  id?: string;
  at: number;
}

interface LiveState {
  mode: "off" | "connecting" | "sse" | "polling";
  feed: LiveEvent[];
  toast: { text: string; at: number } | null;
  setMode: (m: LiveState["mode"]) => void;
  push: (e: LiveEvent) => void;
  setToast: (t: string | null) => void;
}

export const useLive = create<LiveState>((set) => ({
  mode: "off",
  feed: [],
  toast: null,
  setMode: (mode) => set({ mode }),
  push: (e) => set((s) => ({ feed: [e, ...s.feed].slice(0, 40) })),
  setToast: (t) => set({ toast: t ? { text: t, at: Date.now() } : null }),
}));

/**
 * One EventSource per signed-in tab. Server events carry only IDs/status; on each event we
 * invalidate the affected TanStack queries so the UI refetches authoritative data.
 * After repeated failures we fall back to bounded 3 s polling (queries read `mode`).
 */
export function useLiveBridge(userId: string | null) {
  const qc = useQueryClient();
  useEffect(() => {
    const { setMode, push, setToast } = useLive.getState();
    if (!userId || typeof EventSource === "undefined") {
      setMode(userId ? "polling" : "off");
      return;
    }
    let es: EventSource | null = null;
    let failures = 0;
    let closed = false;
    let retryTimer: number | undefined;

    const onEvent = (raw: MessageEvent) => {
      let ev: LiveEvent;
      try {
        ev = { ...JSON.parse(raw.data), at: Date.now() };
      } catch {
        return;
      }
      if (ev.type === "hello") return;
      push(ev);
      if (!(ev as { replayed?: boolean }).replayed) demoSignal({ type: "live_event", kind: ev.kind, issue_id: ev.issue_id, ref: ev.public_ref, status: ev.status });
      qc.invalidateQueries({ queryKey: ["me"] });
      if (ev.issue_id) qc.invalidateQueries({ queryKey: ["issue", ev.issue_id] });
      qc.invalidateQueries({ queryKey: ["admin"] });
      if (ev.type === "notification" && ev.status && ev.public_ref && !(ev as { replayed?: boolean }).replayed) {
        const label = STATUS_LABEL[ev.status] ?? ev.status;
        setToast(ev.kind === "issue_submitted" ? `Request ${ev.public_ref} received` : `Request ${ev.public_ref} is now ${label}`);
      }
      if (ev.type === "town" && ev.kind === "issue_created" && ev.public_ref) setToast(`New report ${ev.public_ref} in the staff queue`);
    };

    const connect = () => {
      if (closed) return;
      setMode("connecting");
      es = new EventSource(paneUrl("/api/v1/me/events"));
      es.onopen = () => {
        failures = 0;
        setMode("sse");
        demoSignal({ type: "live", mode: "sse" });
      };
      es.addEventListener("notification", onEvent);
      es.addEventListener("town", onEvent);
      es.addEventListener("issue_updated", onEvent);
      es.onerror = () => {
        failures += 1;
        if (failures >= 3) {
          es?.close();
          setMode("polling");
          demoSignal({ type: "live", mode: "polling" });
          retryTimer = window.setTimeout(() => {
            failures = 0;
            connect();
          }, 30_000);
        }
      };
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(retryTimer);
      es?.close();
      setMode("off");
    };
  }, [userId, qc]);
}

export function usePollInterval() {
  const mode = useLive((s) => s.mode);
  return mode === "polling" ? 3000 : false;
}
