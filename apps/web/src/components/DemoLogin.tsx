import clsx from "clsx";
import { useNavigate } from "react-router-dom";
import { Check, LogIn } from "lucide-react";
import { PERSONAS, useLogin, useSession } from "../lib/session";
import { errorMessage } from "../lib/api";

/** One-click sample-role sign-in (clearly labelled demo identities, enforced server-side). */
export default function DemoLogin({ redirect, only, title = "Try the demo with a sample role" }:
  { redirect?: Record<string, string>; only?: string[]; title?: string }) {
  const login = useLogin();
  const { data } = useSession();
  const nav = useNavigate();
  const list = PERSONAS.filter((p) => !only || only.includes(p.id));
  return (
    <div>
      <p className="font-display text-2xl text-forest">{title}</p>
      <p className="mt-1 text-sm text-ink-muted">Sample identities for judging - no passwords, no real people. To see a report arrive live, use <strong>Start live demo</strong>: resident and staff side by side, each with its own session, in this one window.</p>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {list.map((p) => {
          const active = data?.user?.persona === p.id;
          return (
            <button key={p.id} type="button" disabled={login.isPending}
              data-testid={`login-${p.id}`}
              onClick={() => login.mutate(p.id, { onSuccess: () => redirect?.[p.role] && nav(redirect[p.role]) })}
              className={clsx("group rounded-2xl border p-4 text-left transition-colors",
                active ? "border-forest bg-forest text-white" : "border-line bg-paper hover:border-forest hover:bg-forest-50")}>
              <span className="flex items-center justify-between">
                <span className="text-lg font-bold">{p.label}</span>
                {active ? <Check className="h-5 w-5" aria-hidden /> : <LogIn className="h-5 w-5 opacity-60" aria-hidden />}
              </span>
              <span className={clsx("mt-1 block text-sm", active ? "text-white/85" : "text-ink-muted")}>{p.sub}</span>
              <span className={clsx("mt-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide", active ? "bg-white/20" : "bg-sand")}>
                Sample role{active ? " · signed in" : ""}
              </span>
            </button>
          );
        })}
      </div>
      {login.isError && <p role="alert" className="mt-2 text-alert">{errorMessage(login.error)}</p>}
    </div>
  );
}
