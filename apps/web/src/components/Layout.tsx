import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import clsx from "clsx";
import { Accessibility, Languages, Menu, MessageCircle, Radio, ShieldCheck, UserRound, X } from "lucide-react";
import { useT } from "../lib/i18n";
import { PERSONAS, roleOf, useLogin, useLogout, useSession } from "../lib/session";
import { useLive, useLiveBridge } from "../lib/live";
import { CursorRing, TownPulse } from "./motion";
import { useUI } from "../state/ui";
import { PANE } from "../lib/api";
import { demoSignal } from "../lib/demo";
import AssistantPanel from "./AssistantPanel";
import { Button } from "./ui";

const NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/explore", label: "Explore" },
  { to: "/services", label: "Services" },
  { to: "/events", label: "Events" },
  { to: "/businesses", label: "Businesses" },
  { to: "/report", label: "Report" },
  { to: "/requests", label: "My Requests" },
];

export function DemoBanner() {
  return (
    <div className="bg-slate px-4 py-1.5 text-center text-sm text-cream" role="note">
      <strong className="text-gold">Demo portal - not sent to municipal authorities.</strong>{" "}
      <span className="opacity-90">Not an official Township of Woolwich service. For emergencies call 9-1-1.</span>
    </div>
  );
}

function Popover({ label, icon, children, align = "right", showLabel = false }: { label: string; icon: React.ReactNode; children: (close: () => void) => React.ReactNode; align?: "left" | "right"; showLabel?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDoc);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDoc);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-2 text-sm font-semibold text-slate hover:bg-sand sm:px-3"
      >
        {icon}
        <span className={showLabel ? "hidden md:inline" : "hidden 2xl:inline"}>{label}</span>
        <span className={showLabel ? "sr-only md:hidden" : "sr-only 2xl:hidden"}>{label}</span>
      </button>
      {open && (
        <div role="dialog" aria-label={label}
          className={clsx("absolute z-50 mt-2 w-80 rounded-2xl border border-line bg-paper p-4 shadow-[var(--shadow-lift)]", align === "right" ? "right-0" : "left-0")}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function AccessibilityMenu() {
  const { textScale, highContrast, reduceMotion, setPrefs } = useUI();
  return (
    <Popover label="Accessibility" icon={<Accessibility className="h-5 w-5" aria-hidden />}>
      {() => (
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-2 font-bold">Text size</legend>
            <div className="flex gap-2">
              {[1, 1.15, 1.3].map((s) => (
                <button key={s} type="button" aria-pressed={textScale === s} onClick={() => setPrefs({ textScale: s })}
                  className={clsx("flex-1 rounded-xl border px-3 py-2 font-bold", textScale === s ? "border-forest bg-forest text-white" : "border-line")}>
                  {s === 1 ? "A" : s === 1.15 ? "A+" : "A++"}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center justify-between gap-3">
            <span className="font-bold">High contrast</span>
            <input type="checkbox" className="h-5 w-5 accent-forest" checked={highContrast} onChange={(e) => setPrefs({ highContrast: e.target.checked })} />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="font-bold">Reduce motion</span>
            <input type="checkbox" className="h-5 w-5 accent-forest" checked={reduceMotion} onChange={(e) => setPrefs({ reduceMotion: e.target.checked })} />
          </label>
          <p className="text-xs text-ink-muted">Every map has an equivalent list. All public pages work with a keyboard.</p>
        </div>
      )}
    </Popover>
  );
}

function LanguageMenu() {
  const { locale, setPrefs } = useUI();
  return (
    <Popover label={locale === "fr" ? "Français" : "English"} icon={<Languages className="h-5 w-5" aria-hidden />}>
      {(close) => (
        <div className="space-y-2">
          {(["en", "fr"] as const).map((l) => (
            <button key={l} type="button" aria-pressed={locale === l} onClick={() => { setPrefs({ locale: l }); close(); }}
              className={clsx("block w-full rounded-xl border px-3 py-2 text-left font-semibold", locale === l ? "border-forest bg-forest-50" : "border-line")}>
              {l === "en" ? "English" : "Français (interface only)"}
            </button>
          ))}
          <p className="text-xs text-ink-muted">French covers the interface only. Official service text stays in English and prevails.</p>
        </div>
      )}
    </Popover>
  );
}

export function RoleSwitcher({ compact = false }: { compact?: boolean }) {
  const { data } = useSession();
  const login = useLogin();
  const logout = useLogout();
  const role = roleOf(data);
  return (
    <Popover showLabel label={data?.authenticated ? `${data.user!.display_name.split(" ")[0]} · ${role}` : "Sample role"} icon={<UserRound className="h-5 w-5" aria-hidden />}>
      {(close) => (
        <div>
          <p className="font-bold">Switch sample role</p>
          <p className="mb-3 text-xs text-ink-muted">Demo identities only - no real accounts. Roles are enforced by the server.</p>
          <div className="space-y-1.5">
            {PERSONAS.map((p) => (
              <button key={p.id} type="button" disabled={login.isPending}
                onClick={() => login.mutate(p.id, { onSuccess: close })}
                aria-pressed={data?.user?.persona === p.id}
                className={clsx("block w-full rounded-xl border px-3 py-2 text-left", data?.user?.persona === p.id ? "border-forest bg-forest-50" : "border-line hover:bg-sand")}>
                <span className="font-semibold">{p.label}</span>
                {!compact && <span className="block text-xs text-ink-muted">{p.sub}</span>}
              </button>
            ))}
          </div>
          {data?.authenticated && (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => logout.mutate(undefined, { onSuccess: close })}>
              Sign out (visitor)
            </Button>
          )}
        </div>
      )}
    </Popover>
  );
}

function LiveDot() {
  const mode = useLive((s) => s.mode);
  if (mode === "off") return null;
  return (
    <span className="hidden items-center gap-1 rounded-full bg-forest-50 px-2 py-1 text-xs font-bold text-forest lg:inline-flex" title="Live updates">
      <Radio className="h-3.5 w-3.5" aria-hidden /> {mode === "sse" ? "Live" : mode === "polling" ? "Polling" : "…"}
    </span>
  );
}

function Toast() {
  const toast = useLive((s) => s.toast);
  const setToast = useLive((s) => s.setToast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast, setToast]);
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2">
      {toast && (
        <div className="anim-in pointer-events-auto rounded-full bg-slate px-5 py-3 font-semibold text-cream shadow-[var(--shadow-lift)]" data-testid="toast">
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const t = useT();
  const { data } = useSession();
  const role = roleOf(data);
  const [menu, setMenu] = useState(false);
  const loc = useLocation();
  const setAssistantOpen = useUI((s) => s.setAssistantOpen);
  useLiveBridge(data?.authenticated ? data.user!.id : null);
  useEffect(() => { setMenu(false); }, [loc.pathname]);
  // Live demo coach (parent page) follows real state: who is signed in here, and which page is open.
  const persona = data ? (data.user?.persona ?? null) : undefined;
  useEffect(() => { if (persona !== undefined) demoSignal({ type: "session", persona }); }, [persona]);
  useEffect(() => { demoSignal({ type: "route", path: loc.pathname + loc.search }); }, [loc.pathname, loc.search]);
  // Braces matter: newer Chrome returns a Promise from scrollTo, which React would treat as a cleanup.
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">Skip to content</a>
      <DemoBanner />
      <header className="sticky top-0 z-40 border-b border-line bg-cream/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1480px] items-center gap-2 px-4 py-2.5 sm:gap-3 lg:px-8">
          <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="CivicVerse home">
            <img src="/logo.svg" alt="" className="h-10 w-10" />
            <span className="leading-tight">
              <span className="block font-display text-xl font-semibold text-forest">CivicVerse</span>
              <span className="hidden text-xs text-ink-muted sm:block">St. Jacobs · Woolwich (demo)</span>
            </span>
          </Link>
          <nav aria-label="Main" className="ml-4 hidden flex-1 lg:block">
            <ul className="flex items-center gap-0.5">
              {NAV.map((n) => (
                <li key={n.to}>
                  <NavLink to={n.to} end={n.end}
                    className={({ isActive }) => clsx("whitespace-nowrap rounded-full px-3 py-2 text-[0.95rem] font-semibold", isActive ? "bg-forest text-white" : "text-slate hover:bg-sand")}>
                    {t(n.label)}
                  </NavLink>
                </li>
              ))}
              {(role === "staff" || role === "admin") && (
                <li>
                  <NavLink to="/admin" className="ml-1 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-night px-3 py-2 text-[0.95rem] font-semibold text-cyan">
                    <ShieldCheck className="h-4 w-4" aria-hidden /> Staff console
                  </NavLink>
                </li>
              )}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-1">
            {PANE && <span className="rounded-full bg-gold px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-slate" title="Live demo pane with its own server session">{PANE === "left" ? "Left pane" : "Right pane"}</span>}
            <LiveDot />
            <AccessibilityMenu />
            <LanguageMenu />
            <RoleSwitcher />
            <span className="hidden 2xl:block">
              <Button size="sm" variant="gold" onClick={() => setAssistantOpen(true)}>
                <MessageCircle className="h-4 w-4" aria-hidden /> {t("Assistant")}
              </Button>
            </span>
            <button type="button" className="rounded-full p-2 lg:hidden" aria-expanded={menu} aria-controls="mobile-nav" onClick={() => setMenu((v) => !v)}>
              {menu ? <X className="h-6 w-6" aria-hidden /> : <Menu className="h-6 w-6" aria-hidden />}
              <span className="sr-only">Menu</span>
            </button>
          </div>
        </div>
        {menu && (
          <nav id="mobile-nav" aria-label="Main mobile" className="border-t border-line bg-cream px-4 py-3 lg:hidden">
            <ul className="grid grid-cols-2 gap-2">
              {NAV.map((n) => (
                <li key={n.to}>
                  <NavLink to={n.to} end={n.end} className={({ isActive }) => clsx("block rounded-xl px-3 py-3 font-semibold", isActive ? "bg-forest text-white" : "bg-paper")}>
                    {t(n.label)}
                  </NavLink>
                </li>
              ))}
              {(role === "staff" || role === "admin") && (
                <li><NavLink to="/admin" className="block rounded-xl bg-night px-3 py-3 font-semibold text-cyan">Staff console</NavLink></li>
              )}
            </ul>
          </nav>
        )}
      </header>
      <main id="main" className="flex-1" tabIndex={-1}>
        <Outlet />
      </main>
      {!PANE && <footer className="mt-16 border-t border-line bg-sand/60">
        <div className="mx-auto grid grid-cols-[minmax(0,1fr)] max-w-[1480px] gap-6 px-4 py-10 text-sm text-ink-muted md:grid-cols-3 lg:px-8">
          <div>
            <p className="font-display text-lg text-forest">CivicVerse (hackathon demo)</p>
            <p className="mt-1">St. Jacobs is a community within the Township of Woolwich, Region of Waterloo, Ontario. This portal is an independent demo and does not speak for the Township.</p>
          </div>
          <div>
            <p className="font-bold text-slate">Data honesty</p>
            <p className="mt-1">Official facts link to woolwich.ca or regionofwaterloo.ca with the date we checked them. Places and businesses come from OpenStreetMap (ODbL). Items marked <em>Sample</em> are fictional.</p>
          </div>
          <div>
            <p className="font-bold text-slate">Photos & map</p>
            <p className="mt-1">Photos from Wikimedia Commons under CC licences (credited on each image). Map data © OpenStreetMap contributors; online tiles by OpenFreeMap.</p>
          </div>
        </div>
      </footer>}
      {!loc.pathname.startsWith("/admin") && !PANE && <button type="button" onClick={() => setAssistantOpen(true)}
        className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full bg-forest p-3.5 font-bold text-white shadow-[var(--shadow-lift)] hover:bg-forest-600 no-print sm:bottom-5 sm:right-5 sm:px-5">
        <MessageCircle className="h-5 w-5" aria-hidden /> <span className="sr-only sm:not-sr-only">{t("Ask a question")}</span>
      </button>}
      <AssistantPanel />
      <Toast />
      <TownPulse />
      <CursorRing />
    </div>
  );
}
