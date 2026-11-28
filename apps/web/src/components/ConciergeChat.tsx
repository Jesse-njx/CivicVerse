import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { AlertOctagon, ArrowRight, Mic, MicOff, Play, Repeat, Send, Sparkles, Square, Volume2 } from "lucide-react";
import { api, errorMessage, TOWN, type Citation, type ConciergeAction, type ConciergeReply } from "../lib/api";
import { useUI } from "../state/ui";
import { CATEGORY_LABEL, fmtDate } from "../lib/format";
import { Badge, Button } from "./ui";

type Msg = { role: "user"; text: string } | { role: "assistant"; reply: ConciergeReply } | { role: "error"; text: string };

const EXAMPLES = [
  "What can I do this weekend?",
  "Where can I find a library?",
  "How do I report a broken streetlight?",
  "Find a wheelchair-accessible public service",
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

function getRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null;
}

export function cardHref(c: Citation): string {
  switch (c.record_type) {
    case "service": return `/services/${c.record_id}`;
    case "event": return `/events/${c.record_id}`;
    case "place": return `/explore?place=${c.record_id}`;
    case "business": return `/businesses?id=${c.record_id}`;
    default: return "/";
  }
}

export function useRunAction() {
  const nav = useNavigate();
  const { setHighlight, setReportDraft, setPrefs, setAssistantOpen } = useUI();
  return (a: ConciergeAction) => {
    const args = a.args as Record<string, string & string[]>;
    switch (a.tool) {
      case "highlight_place":
        setHighlight(args.place_ids);
        nav(`/explore?highlight=${encodeURIComponent((args.place_ids as string[]).join(","))}`);
        break;
      case "draft_issue":
        setReportDraft({ category: args.category, description: args.description, source: "assistant" });
        nav("/report");
        break;
      case "filter_events": nav(`/events?range=${args.range}`); break;
      case "switch_language": setPrefs({ locale: args.locale as "en" | "fr" }); break;
      case "search_services": nav(`/services?q=${encodeURIComponent(args.query)}`); break;
      case "search_events": nav(`/events?q=${encodeURIComponent(args.query)}`); break;
      case "find_places": nav(`/explore?cat=${args.category}`); break;
      case "get_my_request": nav(`/requests/${args.issue_id}`); break;
    }
    if (window.matchMedia("(max-width: 1023px)").matches) setAssistantOpen(false);
  };
}

function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const load = () => setVoices(window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en") || v.lang.startsWith("fr")));
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  return voices;
}

function Waveform({ stream }: { stream: MediaStream | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!stream || !canvas.current) return;
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 64;
    src.connect(an);
    const data = new Uint8Array(an.frequencyBinCount);
    let raf = 0;
    const draw = () => {
      an.getByteFrequencyData(data);
      const c = canvas.current!.getContext("2d")!;
      const { width: w, height: h } = canvas.current!;
      c.clearRect(0, 0, w, h);
      const n = 24, bw = w / n;
      for (let i = 0; i < n; i++) {
        const v = data[i] / 255;
        const bh = Math.max(3, v * h);
        c.fillStyle = "#2189B0";
        c.fillRect(i * bw + 2, (h - bh) / 2, bw - 4, bh);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(raf);
      ctx.close();
    };
  }, [stream]);
  return <canvas ref={canvas} width={240} height={40} className="h-10 w-full" aria-hidden />;
}

export default function ConciergeChat({ compact = false }: { compact?: boolean }) {
  const locale = useUI((s) => s.locale);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [useAI, setUseAI] = useState(false);
  const [speakAnswers, setSpeakAnswers] = useState(false);
  const [voiceName, setVoiceName] = useState("");
  const [listening, setListening] = useState(false);
  const [caption, setCaption] = useState("");
  const [consent, setConsent] = useState<"unknown" | "asking" | "granted">("unknown");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const runAction = useRunAction();
  const voices = useVoices();
  const caps = useQuery({ queryKey: ["caps"], queryFn: () => api<{ ai: { available: boolean; model: string | null } }>("/api/v1/capabilities"), staleTime: 300_000 });
  const Rec = typeof window !== "undefined" ? getRecognition() : null;
  const ttsOK = typeof window !== "undefined" && "speechSynthesis" in window;

  const speak = (t: string) => {
    if (!ttsOK) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t);
    const v = voices.find((x) => x.name === voiceName);
    if (v) u.voice = v;
    u.lang = locale === "fr" ? "fr-CA" : "en-CA";
    window.speechSynthesis.speak(u);
  };

  const ask = useMutation({
    mutationFn: (message: string) =>
      api<ConciergeReply>("/api/v1/ai/concierge", { json: { town_id: TOWN, message, locale, use_ai: useAI } }),
    onSuccess: (reply) => {
      setMsgs((m) => [...m, { role: "assistant", reply }]);
      if (speakAnswers) speak(reply.answer);
    },
    onError: (e) => setMsgs((m) => [...m, { role: "error", text: errorMessage(e) }]),
  });

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [msgs, ask.isPending]);
  useEffect(() => () => {
    recRef.current?.stop();
    stream?.getTracks().forEach((t) => t.stop());
    if (ttsOK) window.speechSynthesis.cancel();
  }, [stream, ttsOK]);

  const send = (q: string) => {
    const s = q.trim();
    if (!s || ask.isPending) return;
    setMsgs((m) => [...m, { role: "user", text: s }]);
    setText("");
    ask.mutate(s);
  };

  const startListening = async () => {
    if (!Rec) return;
    if (consent !== "granted") {
      setConsent("asking");
      return;
    }
    try {
      const st = await navigator.mediaDevices?.getUserMedia?.({ audio: true });
      if (st) setStream(st);
    } catch {
      /* waveform is optional; recognition may still work */
    }
    const r = new Rec();
    r.lang = locale === "fr" ? "fr-CA" : "en-CA";
    r.interimResults = true;
    r.continuous = false;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setCaption(finalText + interim);
    };
    r.onerror = () => setListening(false);
    r.onend = () => {
      setListening(false);
      setStream((s) => {
        s?.getTracks().forEach((t) => t.stop());
        return null;
      });
      if (finalText.trim()) send(finalText);
      setCaption("");
    };
    recRef.current = r;
    setListening(true);
    r.start();
  };

  const stopListening = () => recRef.current?.stop();

  return (
    <div className={clsx("flex h-full flex-col", compact ? "" : "min-h-[560px]")}>
      <div className="flex-1 space-y-4 overflow-y-auto p-1" aria-live="polite">
        {msgs.length === 0 && (
          <div className="space-y-3">
            <p className="text-ink-muted">Ask about places, services or events in St. Jacobs. Answers come only from published records and always show their sources.</p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((e) => (
                <button key={e} type="button" onClick={() => send(e)} className="rounded-full border border-line bg-paper px-3.5 py-2 text-left text-sm font-semibold hover:border-forest hover:bg-forest-50">
                  {e}
                </button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-forest px-4 py-2.5 text-white">{m.text}</div>
          ) : m.role === "error" ? (
            <div key={i} role="alert" className="rounded-2xl bg-alert-50 px-4 py-3 text-alert">{m.text}</div>
          ) : (
            <Answer key={i} reply={m.reply} onAction={runAction} onSpeak={ttsOK ? speak : undefined} />
          ),
        )}
        {ask.isPending && <div className="w-fit animate-pulse rounded-2xl bg-sand px-4 py-2.5 text-ink-muted">{useAI ? "Asking the AI model (can take up to a minute)…" : "Looking up published records…"}</div>}
        <div ref={endRef} />
      </div>

      {consent === "asking" && (
        <div role="dialog" aria-label="Microphone consent" className="mt-3 rounded-2xl border border-gold bg-gold-50 p-4 text-sm">
          <p className="font-bold text-slate">Use your microphone?</p>
          <p className="mt-1 text-slate">Speech recognition is done by your browser. Some browsers (for example Chrome) send the audio to their own speech service. Nothing is recorded by CivicVerse. You can always type instead.</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => { setConsent("granted"); setTimeout(startListening, 0); }}>Allow and start</Button>
            <Button size="sm" variant="secondary" onClick={() => setConsent("unknown")}>No, I'll type</Button>
          </div>
        </div>
      )}
      {listening && (
        <div className="mt-3 rounded-2xl bg-lake-50 p-3">
          <Waveform stream={stream} />
          <p className="min-h-6 text-sm text-lake-700" aria-live="polite">{caption || "Listening…"}</p>
        </div>
      )}

      <form className="mt-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <label className="sr-only" htmlFor={`cv-ask-${compact ? "c" : "p"}`}>Your question</label>
        <textarea id={`cv-ask-${compact ? "c" : "p"}`} rows={1} value={text} maxLength={600}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(text); } }}
          placeholder="Ask about St. Jacobs…" className="min-h-12 flex-1 resize-none rounded-2xl border border-line bg-paper px-4 py-3" />
        {Rec ? (
          <Button type="button" variant={listening ? "danger" : "secondary"} aria-pressed={listening}
            onClick={listening ? stopListening : startListening} aria-label={listening ? "Stop listening" : "Push to talk"}>
            {listening ? <MicOff className="h-5 w-5" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
          </Button>
        ) : (
          <span className="sr-only">Voice input is not supported in this browser; please type.</span>
        )}
        <Button type="submit" disabled={!text.trim() || ask.isPending} aria-label="Send question"><Send className="h-5 w-5" aria-hidden /></Button>
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
        {caps.data?.ai.available ? (
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" className="accent-forest" checked={useAI} onChange={(e) => setUseAI(e.target.checked)} />
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> Use AI model ({caps.data.ai.model}, slower)
          </label>
        ) : (
          <span>AI model not configured - rule-based answers</span>
        )}
        {ttsOK && (
          <>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" className="accent-forest" checked={speakAnswers} onChange={(e) => setSpeakAnswers(e.target.checked)} />
              <Volume2 className="h-3.5 w-3.5" aria-hidden /> Read answers aloud
            </label>
            {voices.length > 0 && (
              <label className="inline-flex items-center gap-1">
                <span className="sr-only">Voice</span>
                <select value={voiceName} onChange={(e) => setVoiceName(e.target.value)} className="max-w-40 rounded border border-line bg-paper px-1 py-0.5">
                  <option value="">Default voice</option>
                  {voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
                </select>
              </label>
            )}
          </>
        )}
        {!Rec && <span>Voice input not supported in this browser</span>}
      </div>
    </div>
  );
}

function Answer({ reply, onAction, onSpeak }: { reply: ConciergeReply; onAction: (a: ConciergeAction) => void; onSpeak?: (t: string) => void }) {
  if (reply.emergency) {
    return (
      <div role="alert" className="rounded-2xl border-2 border-alert bg-alert-50 p-4 text-alert">
        <p className="flex items-center gap-2 text-lg font-bold"><AlertOctagon className="h-6 w-6" aria-hidden /> Call 9-1-1 for emergencies</p>
        <p className="mt-1 text-slate">{reply.answer}</p>
      </div>
    );
  }
  return (
    <div className="rounded-2xl rounded-bl-md border border-line bg-paper p-4 shadow-[var(--shadow-soft)]" data-testid="concierge-answer">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {reply.mode === "live" ? <Badge tone="lake">AI answer · grounded</Badge> : <Badge tone="verified">Rule-based · from published records</Badge>}
        {reply.ai_status?.startsWith("fallback") && <Badge tone="sample">AI unavailable - fallback</Badge>}
      </div>
      <p className="whitespace-pre-line">{reply.answer}</p>
      {reply.notice && <p className="mt-2 text-xs text-ink-muted">{reply.notice}</p>}
      {reply.action && (
        <Button size="sm" variant="gold" className="mt-3" onClick={() => onAction(reply.action!)}>
          {reply.action.label} <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      )}
      {reply.cards.length > 0 && (
        <ul className="mt-3 space-y-2">
          {reply.cards.slice(0, 4).map((c) => (
            <li key={c.record_id}>
              <Link to={cardHref(c)} className="block rounded-xl border border-line px-3 py-2 hover:border-forest hover:bg-forest-50">
                <span className="text-xs font-bold uppercase tracking-wide text-lake-700">{c.record_type} · {CATEGORY_LABEL[c.category] ?? c.category}</span>
                <span className="block font-semibold">{c.title}</span>
                {c.kind === "sample" && <Badge tone="sample" className="mt-1">Sample (fictional)</Badge>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {reply.citations.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold text-forest">Sources ({reply.citations.length})</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-muted">
            {reply.citations.map((c) => (
              <li key={c.record_id}>
                {c.title}
                {c.source_url && <> - <a className="underline" href={c.source_url} target="_blank" rel="noopener noreferrer">source</a></>}
                {c.updated_at && <> · checked {fmtDate(c.updated_at)}</>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {onSpeak && (
        <div className="mt-3 flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => onSpeak(reply.answer)} aria-label="Read answer aloud"><Play className="h-4 w-4" aria-hidden /> Listen</Button>
          <Button size="sm" variant="ghost" onClick={() => window.speechSynthesis.cancel()} aria-label="Stop reading"><Square className="h-4 w-4" aria-hidden /> Stop</Button>
          <Button size="sm" variant="ghost" onClick={() => onSpeak(reply.answer)} aria-label="Repeat answer"><Repeat className="h-4 w-4" aria-hidden /></Button>
        </div>
      )}
    </div>
  );
}
