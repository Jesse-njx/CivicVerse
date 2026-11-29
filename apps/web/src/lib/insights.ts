import { useQuery } from "@tanstack/react-query";
import { api, TOWN } from "./api";
import { usePollInterval } from "./live";

export interface Duration { median_hours: number | null; sample_size: number; min_sample: number }
export interface Metrics {
  status_counts: Record<string, number>;
  open_by_category: Record<string, number>;
  by_category: Record<string, { total: number; open: number }>;
  workload: { staff: string; open_assigned: number }[];
  durations: { acknowledge: Duration; resolve: Duration };
  median_hours_to_acknowledge: number | null;
  acknowledged_sample_size: number;
  live_streams: number;
  ai_usage: { requests: number; failures: number; prompt_tokens: number; completion_tokens: number } | null;
  note: string;
}
export interface AttentionItem {
  id: string; public_ref: string; category: string; status: string; status_label: string; priority: string | null;
  created_at: string; age_hours: number; severity: number; reasons: { rule: string; label: string; severity: number }[];
}
export interface TownSummary {
  reports: { open: number; resolved_or_closed: number; note: string };
  events_today: { total: number; official: number; sample: number };
  events_weekend: { total: number; official: number; sample: number };
  services: { total: number; verified_source: number };
  demo_today: string;
}
export interface Weather {
  status: "live" | "stale" | "unavailable";
  temperature_c?: number; feels_like_c?: number | null; wind_kmh?: number | null; precipitation_mm?: number | null;
  condition?: string; observed_local?: string; timezone?: string; fetched_at?: string | null; reason?: string;
  source: { name: string; url: string; license: string };
}

export const OPEN = ["submitted", "acknowledged", "assigned", "in_progress"] as const;
export const openCount = (m?: Metrics) => (m ? OPEN.reduce((a, s) => a + (m.status_counts[s] ?? 0), 0) : null);

export function fmtHours(h: number) {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

export function useMetrics(enabled = true) {
  const poll = usePollInterval();
  return useQuery({ queryKey: ["admin", "metrics"], enabled, refetchInterval: poll,
    queryFn: ({ signal }) => api<Metrics>(`/api/v1/admin/metrics?town_id=${TOWN}`, { signal }) });
}
export function useAttention(enabled = true) {
  const poll = usePollInterval();
  return useQuery({ queryKey: ["admin", "attention"], enabled, refetchInterval: poll,
    queryFn: ({ signal }) => api<{ items: AttentionItem[]; rules: { rule: string; text: string }[] }>(`/api/v1/admin/attention?town_id=${TOWN}`, { signal }) });
}
export function useTownSummary() {
  // Aggregate counts only. Signed-in tabs also refresh it on every live event; visitors re-read it every 20 s.
  return useQuery({ queryKey: ["town-summary"], staleTime: 15_000, refetchInterval: 20_000,
    queryFn: ({ signal }) => api<TownSummary>(`/api/v1/towns/${TOWN}/summary`, { signal }) });
}
export function useWeather() {
  return useQuery({ queryKey: ["weather"], staleTime: 120_000, refetchInterval: 600_000, retry: false,
    queryFn: ({ signal }) => api<Weather>(`/api/v1/towns/${TOWN}/weather`, { signal }) });
}
