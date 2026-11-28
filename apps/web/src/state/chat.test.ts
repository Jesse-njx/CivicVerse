import { afterEach, describe, expect, it, vi } from "vitest";
import { useChat } from "./chat";

const reply = (mode: "rules" | "live", extra: Record<string, unknown> = {}) => ({
  emergency: false, mode, ai_status: null, notice: null, answer: mode === "rules" ? "rules answer" : "model answer",
  citations: [], cards: [], action: null, grounded: true, ...extra,
});

function mockFetch(second: () => Promise<Response>) {
  let n = 0;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    n += 1;
    if (n === 1) return new Response(JSON.stringify(reply("rules")), { headers: { "content-type": "application/json" } });
    return second();
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  useChat.setState({ msgs: [], rulesPending: false });
});

describe("concierge chat store", () => {
  it("shows the rules answer before the model answer arrives, then attaches the model answer", async () => {
    let release!: (r: Response) => void;
    const slow = new Promise<Response>((r) => { release = r; });
    const f = mockFetch(() => slow);
    const done = useChat.getState().send("library?", { locale: "en", useAI: true });
    await vi.waitFor(() => expect(useChat.getState().msgs).toHaveLength(2));
    const first = useChat.getState().msgs[1];
    expect(first.role === "assistant" && first.reply.answer).toBe("rules answer");
    expect(first.role === "assistant" && first.model?.status).toBe("pending");
    expect(useChat.getState().rulesPending).toBe(false); // the user can keep asking
    expect(JSON.parse(String(f.mock.calls[0][1]!.body)).use_ai).toBe(false);
    release(new Response(JSON.stringify(reply("live", { answered_by: { kind: "fallback", model: "served-x" } })), { headers: { "content-type": "application/json" } }));
    await done;
    const m = useChat.getState().msgs[1];
    expect(m.role === "assistant" && m.model?.status).toBe("done");
    expect(m.role === "assistant" && m.model?.reply?.answered_by?.model).toBe("served-x");
  });

  it("marks the model try as failed with the server note when only rules came back", async () => {
    mockFetch(async () => new Response(JSON.stringify(reply("rules", { ai_note: "Fallback model (x) has no credit (HTTP 402). Rule-based answer shown." })), { headers: { "content-type": "application/json" } }));
    await useChat.getState().send("weekend?", { locale: "en", useAI: true });
    const m = useChat.getState().msgs[1];
    expect(m.role === "assistant" && m.model?.status).toBe("failed");
    expect(m.role === "assistant" && m.model?.error).toMatch(/402/);
  });
});
