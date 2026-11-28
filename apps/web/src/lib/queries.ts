import { useQuery } from "@tanstack/react-query";
import { api, TOWN, type Announcement, type EventItem, type Place, type Service, type Town } from "./api";

export function useTown() {
  return useQuery({ queryKey: ["town"], queryFn: ({ signal }) => api<Town>(`/api/v1/towns/${TOWN}`, { signal }), staleTime: 300_000 });
}

export function usePlaces(params: { categories?: string; q?: string; includeBusinesses?: boolean } = {}) {
  const sp = new URLSearchParams();
  if (params.categories) sp.set("categories", params.categories);
  if (params.q) sp.set("q", params.q);
  if (params.includeBusinesses === false) sp.set("include_businesses", "false");
  sp.set("limit", "300");
  return useQuery({
    queryKey: ["places", params],
    queryFn: ({ signal }) => api<{ items: Place[] }>(`/api/v1/towns/${TOWN}/places?${sp}`, { signal }),
    staleTime: 60_000,
  });
}

export function useServices(q?: string, category?: string) {
  const sp = new URLSearchParams();
  if (q) sp.set("q", q);
  if (category) sp.set("category", category);
  return useQuery({
    queryKey: ["services", q ?? "", category ?? ""],
    queryFn: ({ signal }) => api<{ items: Service[] }>(`/api/v1/towns/${TOWN}/services?${sp}`, { signal }),
    staleTime: 60_000,
  });
}

export function useEvents(range?: string) {
  return useQuery({
    queryKey: ["events", range ?? "all"],
    queryFn: ({ signal }) => api<{ items: EventItem[] }>(`/api/v1/towns/${TOWN}/events${range ? `?range=${range}` : ""}`, { signal }),
    staleTime: 60_000,
  });
}

export function useAnnouncements() {
  return useQuery({
    queryKey: ["announcements"],
    queryFn: ({ signal }) => api<{ items: Announcement[] }>(`/api/v1/towns/${TOWN}/announcements`, { signal }),
    staleTime: 60_000,
  });
}
