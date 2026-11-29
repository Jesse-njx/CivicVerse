import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Copy, Play, RotateCcw, X } from "lucide-react";
import { api, ApiError, csrfToken, errorMessage } from "../lib/api";
import { DEMO_MSG } from "../lib/demo";
import { STATUS_LABEL } from "../lib/format";
import { Button } from "../components/ui";

/**
 * Live demo: the resident side and the staff side of the SAME app, side by side in one browser profile.
 * Each pane is a same-origin iframe with its own server session (separate cookie pair, demo personas only),
 * so a report filed on the left really arrives on the right over SSE, and the resolution really comes back.
 *
 * The coach never fakes progress: every step completes only when a pane reports a real event
 * (an API call succeeded, a live update arrived, a page opened).
 */

type Side = "left" | "right";
interface Msg { source: string; pane: Side; at: number; type: string; [k: string]: unknown }

interface DemoState {
  persona: Partial<Record<Side, string | null>>;
  live: Partial<Record<Side, string>>;
  path: Partial<Record<Side, string>>;
  uploadedAt?: number;
  reportStep: number;
  issue?: { id: string; ref: string; at: number };
  staffSawAt?: number;
  openedAt?: number;
  staffDid: Record<string, number>;
  residentSaw: Record<string, number>;
  /** New-ticket events seen by the staff side, by issue id (they can arrive before the resident's API response). */
  staffSeen: Record<string, number>;
}
const EMPTY: DemoState = { persona: {}, live: {}, path: {}, reportStep: 0, staffDid: {}, residentSaw: {}, staffSeen: {} };

const RESIDENTS = ["resident_a", "resident_b"];
const STAFF = ["staff", "staff_parks", "admin"];
const SENTENCE = "The street light outside the theatre on King Street has been out for three nights.";
const PANE_START: Record<Side, string> = { left: "/report", right: "/admin?tab=queue" };

interface Step {
  id: string;
  side: Side | "both";
  title: string;
  doThis: (s: DemoState) => React.ReactNode;
  happened?: (s: DemoState) => React.ReactNode;
  done: (s: DemoState) => boolean;
}

const t = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", second: "2-digit" }) : "");
const lag = (a?: number, b?: number) => (a && b ? `${Math.max(0, (b - a) / 1000).toFixed(1)} s` : "");

const STEPS: Step[] = [
  {
    id: "signin", side: "both", title: "Sign in on both sides",
    doThis: () => <>Press <strong>Sign in both sides</strong>: Resident A on the left, Staff on the right. Each side gets its own real server session.</>,
    done: (s) => RESIDENTS.includes(s.persona.left ?? "") && STAFF.includes(s.persona.right ?? ""),
  },
  {
    id: "photo", side: "left", title: "Resident: add a photo",
    doThis: () => <>On the left, press <strong>Use the sample street-light photo</strong> (on a phone: <strong>Take a photo</strong>).</>,
    happened: (s) => s.persona.left && s.persona.right ? <>Both sides are signed in with separate sessions. The staff side is listening for live updates{s.live.right === "sse" ? " (connected)" : ""}.</> : null,
    done: (s) => !!s.uploadedAt || s.reportStep >= 1 || !!s.issue,
  },
  {
    id: "pin", side: "left", title: "Resident: pin the location",
    doThis: () => <>Press <strong>Next: location</strong>, tap the map or <strong>Pin at map centre</strong>, then <strong>Next: details</strong>.</>,
    happened: (s) => s.uploadedAt ? <>The server re-encoded the photo and removed its EXIF/GPS data ({t(s.uploadedAt)}).</> : null,
    done: (s) => s.reportStep >= 2 || !!s.issue,
  },
  {
    id: "submit", side: "left", title: "Resident: describe and submit",
    doThis: () => <>Type one sentence, press <strong>Suggest a category</strong>, tick both boxes, then <strong>Submit request</strong>.</>,
    done: (s) => !!s.issue,
  },
  {
    id: "track", side: "left", title: "Resident: open the tracking page",
    doThis: () => <>On the left, press <strong>Track this request</strong>. From now on, leave the left side alone.</>,
    happened: (s) => s.issue ? <>Request <strong className="font-mono">{s.issue.ref}</strong> was saved by the API at {t(s.issue.at)}.{s.staffSawAt ? <> The staff queue received it as a live event {lag(s.issue.at, s.staffSawAt)} later, without a reload.</> : null}</> : null,
    done: (s) => !!s.issue && (s.path.left ?? "").startsWith(`/requests/${s.issue.id}`),
  },
  {
    id: "open", side: "right", title: "Staff: open the new ticket",
    doThis: (s) => <>On the right, click <strong className="font-mono">{s.issue?.ref ?? "the new ticket"}</strong> at the top of the ticket queue.</>,
    happened: (s) => s.staffSawAt ? <>It reached the staff queue at {t(s.staffSawAt)} over server-sent events.</> : <>Waiting for the staff side to receive it…</>,
    done: (s) => !!s.openedAt,
  },
  {
    id: "ack", side: "right", title: "Staff: acknowledge",
    doThis: () => <>Press <strong>Acknowledge</strong>. The server only offers the steps its state machine allows.</>,
    done: (s) => !!s.staffDid.acknowledged,
  },
  {
    id: "assign", side: "right", title: "Staff: assign",
    doThis: () => <>Press <strong>Assign…</strong>, then <strong>Confirm assignment</strong>.</>,
    happened: (s) => s.residentSaw.acknowledged ? <>The resident side was told “Acknowledged” {lag(s.staffDid.acknowledged, s.residentSaw.acknowledged)} after the click.</> : null,
    done: (s) => !!s.staffDid.assigned,
  },
  {
    id: "start", side: "right", title: "Staff: start work",
    doThis: () => <>Press <strong>Start work</strong>.</>,
    done: (s) => !!s.staffDid.in_progress,
  },
  {
    id: "resolve", side: "right", title: "Staff: mark resolved",
    doThis: () => <>Press <strong>Mark resolved</strong>.</>,
    done: (s) => !!s.staffDid.resolved,
  },
  {
    id: "synced", side: "left", title: "Resident: it updates by itself",
    doThis: () => <>Hands off. Watch the left side: the status changes to <strong>Resolved</strong> without a reload.</>,
    happened: () => <>Staff marked it resolved. The server sends the resident only the ticket ID and status; the page then re-reads the ticket from the API.</>,
    done: (s) => !!s.residentSaw.resolved,
  },
];

function reduce(s: DemoState, m: Msg): DemoState {
  const side = m.pane;
  switch (m.type) {
    case "session": return { ...s, persona: { ...s.persona, [side]: (m.persona as string | null) ?? null } };
    case "live": return { ...s, live: { ...s.live, [side]: String(m.mode) } };
    case "route": return { ...s, path: { ...s.path, [side]: String(m.path) } };
    case "upload": return side === "left" ? { ...s, uploadedAt: m.at } : s;
    case "report_step": return side === "left" ? { ...s, reportStep: Math.max(s.reportStep, Number(m.step)) } : s;
    case "issue_created":
      return side === "left" ? { ...s, issue: { id: String(m.id), ref: String(m.ref), at: m.at }, staffSawAt: s.staffSeen[String(m.id)], openedAt: undefined, staffDid: {}, residentSaw: {} } : s;
    case "ticket_opened":
      return side === "right" && s.issue && m.id === s.issue.id ? { ...s, openedAt: s.openedAt ?? m.at } : s;
    case "transition":
      return side === "right" && s.issue && m.id === s.issue.id ? { ...s, staffDid: { ...s.staffDid, [String(m.status)]: m.at } } : s;
    case "live_event": {
      if (side === "right" && m.kind === "issue_created" && m.issue_id) {
        s = { ...s, staffSeen: { ...s.staffSeen, [String(m.issue_id)]: m.at } };
      }
      if (!s.issue || m.issue_id !== s.issue.id) return s;
      if (side === "right" && m.kind === "issue_created") return { ...s, staffSawAt: s.staffSawAt ?? m.at };
      if (side === "left" && m.status) return { ...s, residentSaw: { ...s.residentSaw, [String(m.status)]: s.residentSaw[String(m.status)] ?? m.at } };
      return s;
    }
    default: return s;
  }
}

async function paneLogin(pane: Side, persona: string) {
  return api("/api/v1/auth/demo-login", { json: { persona }, headers: { "X-CV-Pane": pane } });
}

export default function LiveDemo() {
  const [state, setState] = useState<DemoState>(EMPTY);
  const [coachOpen, setCoachOpen] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<Side>("left");
  const [keys, setKeys] = useState<Record<Side, number>>({ left: 0, right: 0 });
  const [src, setSrc] = useState<Record<Side, string>>({ left: "/", right: "/admin?tab=queue" });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [copied, setCopied] = useState(false);
  const frames = { left: useRef<HTMLIFrameElement>(null), right: useRef<HTMLIFrameElement>(null) };

  useEffect(() => {
    document.title = "Live demo · CivicVerse";
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const m = e.data as Msg;
      if (!m || m.source !== DEMO_MSG || (m.pane !== "left" && m.pane !== "right")) return;
      if (e.source !== frames[m.pane].current?.contentWindow) return;
      setState((s) => reduce(s, m));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
    // frames refs are stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = useMemo(() => STEPS.findIndex((st) => !st.done(state)), [state]);
  const finished = current === -1;
  const step = finished ? null : STEPS[current];

  // On narrow screens only one pane is visible: follow the side the next step needs.
  useEffect(() => { if (step && step.side !== "both") setTab(step.side); }, [step]);

  const reload = useCallback((side: Side, path?: string) => {
    if (path) setSrc((s) => ({ ...s, [side]: path }));
    setKeys((k) => ({ ...k, [side]: k[side] + 1 }));
  }, []);

  const signInBoth = async () => {
    setBusy("signin");
    setErr(null);
    try {
      await paneLogin("left", "resident_a");
      await paneLogin("right", "staff");
      setState((s) => ({ ...EMPTY, live: s.live }));
      reload("left", PANE_START.left);
      reload("right", PANE_START.right);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const resetDemo = async () => {
    setBusy("reset");
    setErr(null);
    try {
      // Runs as the right pane's staff session (server checks role, CSRF and Origin as usual).
      await api("/api/v1/demo/reset", { method: "POST", headers: { "X-CV-Pane": "right", "X-CSRF-Token": csrfToken("right") ?? "" } });
      setConfirmReset(false);
      setState((s) => ({ ...EMPTY, persona: s.persona, live: s.live }));
      reload("left", PANE_START.left);
      reload("right", PANE_START.right);
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 401 ? "Sign in both sides first: the reset runs as the staff side." : errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const restart = () => {
    setState((s) => ({ ...EMPTY, persona: s.persona, live: s.live }));
    setCoachOpen(true);
    setCollapsed(false);
    reload("left", PANE_START.left);
    reload("right", PANE_START.right);
  };

  const copySentence = async () => {
    try {
      await navigator.clipboard.writeText(SENTENCE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const staffSignedIn = STAFF.includes(state.persona.right ?? "");
  const highlight = (side: Side) => coachOpen && step && (step.side === side || step.side === "both");

  return (
    <div className="flex h-[100dvh] flex-col bg-cream text-slate" data-testid="live-demo">
      {/* One top bar: exit + title, then the guide (step, instruction, what happened, actions). It replaces the
          separate header and the tall guide card, so the two panes get the height. */}
      <header className={clsx("relative mx-2 mt-2 flex flex-wrap items-start gap-x-3 gap-y-1 rounded-2xl border px-3 py-2 shadow-[var(--shadow-soft)] sm:mx-3",
        coachOpen ? "border-gold/70 bg-gold-50" : "border-line bg-paper")}>
        <div className="flex shrink-0 items-center gap-1 pt-0.5">
          <Link to="/" className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm font-semibold text-slate transition-colors hover:bg-sand" title="Exit the live demo">
            <ArrowLeft className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Exit</span>
          </Link>
          <h1 className="whitespace-nowrap border-l border-line pl-3 text-base font-bold text-slate">Live demo</h1>
        </div>

        {coachOpen ? (
          <section aria-label="Demo guide" aria-live="polite" data-testid="coach" className="order-last min-w-0 basis-full pb-1.5 md:order-none md:basis-0 md:flex-1 md:pb-1">
            {step ? (
              <div className="min-w-0">
                <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="micro whitespace-nowrap text-gold-700">Step {current + 1} / {STEPS.length}</span>
                  {step.side !== "both" && (
                    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-gold px-2 py-0.5 text-[11px] font-semibold text-slate">
                      {step.side === "left" ? <><ArrowLeft className="h-3 w-3" aria-hidden /> Resident</> : <>Staff <ArrowRight className="h-3 w-3" aria-hidden /></>}
                    </span>
                  )}
                  <span key={step.id} className="anim-in font-bold text-slate sm:text-[1.05rem]" data-testid="coach-title">{step.title}</span>
                </p>
                {!collapsed && <p className="text-[0.95rem]">{step.doThis(state)}</p>}
                {!collapsed && step.happened?.(state) && (
                  <p className="mt-0.5 text-sm text-ink-muted"><span className="font-semibold text-slate">Just happened: </span>{step.happened(state)}</p>
                )}
              </div>
            ) : (
              <Summary s={state} collapsed={collapsed} />
            )}
            {err && <p role="alert" className="mt-1 text-sm font-semibold text-alert">{err}</p>}
          </section>
        ) : (
          <p className="hidden min-w-0 flex-1 truncate pt-1 text-sm text-ink-muted md:block">
            A resident on their phone, the town's staff console beside it. Each has its own real server session. Demo data only.
          </p>
        )}

        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {coachOpen && step?.id === "signin" && (
            <Button size="sm" onClick={signInBoth} disabled={busy === "signin"} data-testid="demo-signin">
              {busy === "signin" ? "Signing in…" : "Sign in both sides"}
            </Button>
          )}
          {coachOpen && step?.id === "submit" && (
            <Button size="sm" variant="secondary" onClick={copySentence}><Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy a sentence"}</Button>
          )}
          {coachOpen && finished && <Button size="sm" onClick={restart} data-testid="demo-restart"><RotateCcw className="h-4 w-4" aria-hidden /> Run again</Button>}
          {!coachOpen && <Button size="sm" variant="gold" onClick={() => setCoachOpen(true)}><Play className="h-4 w-4" aria-hidden /> Show guide</Button>}
          {confirmReset ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sand px-2.5 py-1 text-sm">
              Reset demo tickets?
              <Button size="sm" variant="danger" onClick={resetDemo} disabled={busy === "reset"} data-testid="demo-confirm-reset">{busy === "reset" ? "Resetting…" : "Reset"}</Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirmReset(false)}>Cancel</Button>
            </span>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setConfirmReset(true)} disabled={!staffSignedIn}
              title={staffSignedIn ? "Reset demo data (runs as the staff side)" : "Sign in both sides first"} aria-label="Reset demo data">
              <RotateCcw className="h-4 w-4" aria-hidden /> <span className="hidden xl:inline">Reset data</span>
            </Button>
          )}
          {coachOpen && (
            <>
              <button type="button" onClick={() => setCollapsed((v) => !v)} className="rounded-full p-1.5 hover:bg-gold/25" aria-label={collapsed ? "Expand guide" : "Collapse guide"}>
                {collapsed ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronUp className="h-4 w-4" aria-hidden />}
              </button>
              <button type="button" onClick={() => setCoachOpen(false)} className="rounded-full p-1.5 hover:bg-sand" aria-label="Hide guide" data-testid="coach-dismiss">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </>
          )}
        </div>

        {/* progress: a hairline along the bottom edge of the bar */}
        {coachOpen && (
          <ol className="absolute inset-x-4 bottom-0 flex gap-0.5" aria-label={`Progress: ${finished ? STEPS.length : current} of ${STEPS.length} steps done`}>
            {STEPS.map((st, i) => (
              <li key={st.id} title={st.title}
                className={clsx("h-[3px] flex-1 rounded-full transition-colors duration-500", finished || i < current ? "bg-forest" : i === current ? "bg-gold" : "bg-gold/25")} />
            ))}
          </ol>
        )}
      </header>

      {/* Narrow screens: one pane at a time; both stay loaded and connected. */}
      <div role="tablist" aria-label="Demo side" className="mx-2 mt-2 grid grid-cols-2 gap-1 rounded-full bg-sand p-1 lg:hidden">
        {(["left", "right"] as const).map((side) => (
          <button key={side} role="tab" aria-selected={tab === side} onClick={() => setTab(side)}
            className={clsx("rounded-full px-3 py-1.5 text-sm font-semibold transition-colors duration-200", tab === side ? "bg-forest text-white" : "text-slate")}>
            {side === "left" ? "Resident" : "Staff"}
            {highlight(side) && tab !== side && <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-gold" aria-label="next step here" />}
          </button>
        ))}
      </div>

      {/* Desktop: the resident in a phone frame + a large staff console. */}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 p-2 sm:p-3 lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-5 lg:px-5 lg:py-4">
        {(["left", "right"] as const).map((side) => (
          <section key={side} aria-label={side === "left" ? "Resident side" : "Staff side"}
            className={clsx("anim-in min-h-0 flex-col overflow-hidden ring-2 transition-shadow duration-500 lg:flex",
              tab === side ? "flex" : "hidden",
              side === "left"
                ? "rounded-2xl border border-line bg-cream lg:mx-auto lg:h-[min(100%,844px)] lg:w-[380px] lg:self-center lg:rounded-[2.6rem] lg:border-[9px] lg:border-[#2B3A30] lg:shadow-[0_30px_70px_-24px_rgba(94,70,28,.55)]"
                : "rounded-2xl border border-line bg-cream shadow-[var(--shadow-soft)]",
              highlight(side) ? "ring-gold shadow-[0_0_0_6px_rgba(232,163,61,0.28)]" : "ring-transparent")}>
            <PaneBar side={side} persona={state.persona[side]} live={state.live[side]} />
            <iframe key={keys[side]} ref={frames[side]} name={`cv-pane-${side}`} src={src[side]}
              title={side === "left" ? "Resident side of CivicVerse" : "Staff side of CivicVerse"}
              data-testid={`pane-${side}`} className="min-h-0 w-full flex-1 border-0 bg-cream" />
          </section>
        ))}
      </div>
    </div>
  );
}

/** One line above each pane. The resident's reads like a phone status bar; it never wraps. */
function PaneBar({ side, persona, live }: { side: Side; persona?: string | null; live?: string }) {
  const who = persona ? personaLabel(persona) : "signed out";
  const dot = <span className={clsx("h-2 w-2 shrink-0 rounded-full", live === "sse" ? "live-dot bg-gold" : live === "polling" ? "bg-gold/50" : "bg-line")} aria-hidden />;
  const liveText = live === "sse" ? "live" : live === "polling" ? "polling" : "offline";
  if (side === "left") {
    return (
      <div className="flex shrink-0 items-center gap-2 whitespace-nowrap bg-[#2B3A30] px-5 pb-1.5 pt-1 text-[11px] font-semibold text-white/90 lg:pt-2" title={`${who} · own server session`}>
        <span className="micro text-gold">Resident</span>
        <span className="min-w-0 truncate font-normal text-white/80">{who}</span>
        <span className="mx-auto hidden h-1.5 w-16 shrink-0 rounded-full bg-[#5A6B5E] lg:block" aria-hidden />
        <span className="ml-auto inline-flex items-center gap-1.5 font-normal lg:ml-0">{dot}{liveText}</span>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap border-b border-line bg-paper px-3 py-1.5 text-xs text-slate">
      <span className="micro text-forest">Staff console</span>
      <span className="min-w-0 truncate">{who} · own session</span>
      <span className="ml-auto inline-flex items-center gap-1.5">{dot}{liveText}</span>
    </div>
  );
}

function personaLabel(p: string) {
  return ({ resident_a: "Resident A (Alex)", resident_b: "Resident B (Blair)", staff: "Staff (Sam)", staff_parks: "Staff (Pat, Parks)", admin: "Admin (Avery)" } as Record<string, string>)[p] ?? p;
}

function Summary({ s, collapsed }: { s: DemoState; collapsed: boolean }) {
  if (!s.issue) return null;
  const start = s.issue.at;
  // side: who recorded the event (resident pane = gold rule, staff pane = green rule)
  const rows: [string, number | undefined, Side][] = [
    ["Resident submitted", s.issue.at, "left"],
    ["Staff queue (live)", s.staffSawAt, "right"],
    ...(["acknowledged", "assigned", "in_progress", "resolved"] as const).map((st) => [STATUS_LABEL[st], s.staffDid[st], "right"] as [string, number | undefined, Side]),
    ["Resident saw Resolved (live)", s.residentSaw.resolved, "left"],
  ];
  const end = s.residentSaw.resolved;
  return (
    <div data-testid="coach-summary" className="min-w-0">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="micro whitespace-nowrap text-gold-700">Demo complete</span>
        <span className="inline-flex items-center gap-1.5 font-bold text-slate sm:text-[1.05rem]"><Check className="h-4 w-4 self-center text-forest" aria-hidden /> You reported it, and watched it get fixed.</span>
        <span className="text-sm text-ink-muted">
          Request <strong className="font-mono text-slate">{s.issue.ref}</strong> submitted {t(start)}
          {end ? <> · resolved on the resident's screen <strong className="font-mono text-slate">{lag(start, end)}</strong> after submitting</> : null}
        </span>
      </p>
      {!collapsed && (
        <ol className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4 xl:grid-cols-7" aria-label="Timeline recorded from real events in each pane; every change is also in the staff audit log">
          {rows.map(([label, at, side]) => (
            <li key={label} className={clsx("min-w-0 border-l-2 pl-2 leading-tight", side === "left" ? "border-gold" : "border-forest/60")}
              title={`${side === "left" ? "Resident pane" : "Staff pane"} · ${at ? t(at) : "not recorded"}`}>
              <span className="block text-xs text-ink-muted">{label}</span>
              <span className="whitespace-nowrap font-mono text-sm font-semibold tabular-nums text-slate">{at ? `+${lag(start, at)}` : "-"}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
