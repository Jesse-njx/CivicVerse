import { create } from "zustand";
import { api, errorMessage, TOWN, type ConciergeReply } from "../lib/api";

/**
 * Concierge conversation shared by the drawer and the full page, kept outside React components so
 * navigation never cancels a request. The rule-based answer is requested first and shown at once;
 * the optional model answer runs in the background and is attached to the same message when it arrives.
 */
export interface ModelTry {
  status: "pending" | "done" | "failed";
  startedAt: number;
  finishedAt?: number;
  reply?: ConciergeReply;
  error?: string;
}
export type ChatMsg =
  | { id: number; role: "user"; text: string }
  | { id: number; role: "assistant"; reply: ConciergeReply; model?: ModelTry }
  | { id: number; role: "error"; text: string };

interface ChatState {
  msgs: ChatMsg[];
  rulesPending: boolean;
  send: (q: string, opts: { locale: string; useAI: boolean; onAnswer?: (r: ConciergeReply) => void }) => Promise<void>;
  clear: () => void;
}

let nextId = 1;

export const useChat = create<ChatState>((set, get) => ({
  msgs: [],
  rulesPending: false,
  clear: () => set({ msgs: [] }),
  send: async (q, { locale, useAI, onAnswer }) => {
    const message = q.trim();
    if (!message || get().rulesPending) return;
    set((s) => ({ msgs: [...s.msgs, { id: nextId++, role: "user", text: message }], rulesPending: true }));
    let rules: ConciergeReply;
    try {
      rules = await api<ConciergeReply>("/api/v1/ai/concierge", { json: { town_id: TOWN, message, locale, use_ai: false } });
    } catch (e) {
      set((s) => ({ msgs: [...s.msgs, { id: nextId++, role: "error", text: `${errorMessage(e)} Please try again.` }], rulesPending: false }));
      return;
    }
    const id = nextId++;
    const wantModel = useAI && !rules.emergency;
    set((s) => ({
      msgs: [...s.msgs, { id, role: "assistant", reply: rules, model: wantModel ? { status: "pending", startedAt: Date.now() } : undefined }],
      rulesPending: false,
    }));
    onAnswer?.(rules);
    if (!wantModel) return;
    const patch = (m: ModelTry) =>
      set((s) => ({ msgs: s.msgs.map((x) => (x.id === id && x.role === "assistant" ? { ...x, model: m } : x)) }));
    const startedAt = Date.now();
    try {
      const r = await api<ConciergeReply>("/api/v1/ai/concierge", { json: { town_id: TOWN, message, locale, use_ai: true } });
      if (r.mode === "live") patch({ status: "done", startedAt, finishedAt: Date.now(), reply: r });
      else patch({ status: "failed", startedAt, finishedAt: Date.now(), error: (r.ai_note ?? "The model did not answer.").replace(" Rule-based answer shown.", "") });
    } catch (e) {
      patch({ status: "failed", startedAt, finishedAt: Date.now(), error: errorMessage(e) });
    }
  },
}));
