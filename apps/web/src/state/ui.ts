import { create } from "zustand";

export type Locale = "en" | "fr";

interface Prefs {
  textScale: number;
  highContrast: boolean;
  reduceMotion: boolean;
  locale: Locale;
}

function loadPrefs(): Prefs {
  const base: Prefs = {
    textScale: 1,
    highContrast: false,
    reduceMotion: typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    locale: "en",
  };
  try {
    const raw = localStorage.getItem("cv-prefs");
    return raw ? { ...base, ...JSON.parse(raw) } : base;
  } catch {
    return base;
  }
}

export interface ReportDraft {
  category?: string;
  description?: string;
  source?: string;
}

interface UIState extends Prefs {
  assistantOpen: boolean;
  highlightIds: string[];
  reportDraft: ReportDraft | null;
  setPrefs: (p: Partial<Prefs>) => void;
  setAssistantOpen: (v: boolean) => void;
  setHighlight: (ids: string[]) => void;
  setReportDraft: (d: ReportDraft | null) => void;
}

export function applyPrefs(p: Prefs) {
  const html = document.documentElement;
  html.style.setProperty("--text-scale", String(p.textScale));
  html.classList.toggle("hc", p.highContrast);
  html.classList.toggle("rm", p.reduceMotion);
  html.lang = p.locale;
}

export const useUI = create<UIState>((set, get) => ({
  ...loadPrefs(),
  assistantOpen: false,
  highlightIds: [],
  reportDraft: null,
  setPrefs: (p) => {
    set(p);
    const s = get();
    const prefs = { textScale: s.textScale, highContrast: s.highContrast, reduceMotion: s.reduceMotion, locale: s.locale };
    try {
      localStorage.setItem("cv-prefs", JSON.stringify(prefs));
    } catch {
      /* storage unavailable: preferences just won't persist */
    }
    applyPrefs(prefs);
  },
  setAssistantOpen: (v) => set({ assistantOpen: v }),
  setHighlight: (ids) => set({ highlightIds: ids }),
  setReportDraft: (d) => set({ reportDraft: d }),
}));
