import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, TOWN, type SessionInfo } from "./api";

export const PERSONAS = [
  { id: "resident_a", label: "Resident A", sub: "Alex - reports and tracks issues", role: "resident" },
  { id: "resident_b", label: "Resident B", sub: "Blair - a second resident (privacy check)", role: "resident" },
  { id: "staff", label: "Staff", sub: "Sam - Operations, works the ticket queue", role: "staff" },
  { id: "admin", label: "Admin", sub: "Avery - publishes content, resets the demo", role: "admin" },
] as const;

export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: ({ signal }) => api<SessionInfo>("/api/v1/auth/session", { signal }),
    staleTime: 30_000,
  });
}

export function roleOf(s: SessionInfo | undefined): "visitor" | "resident" | "staff" | "admin" {
  if (!s?.authenticated) return "visitor";
  return s.memberships.find((m) => m.town_slug === TOWN)?.role ?? "visitor";
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (persona: string) => api<SessionInfo>("/api/v1/auth/demo-login", { json: { persona } }),
    onSuccess: (data) => {
      qc.clear();
      qc.setQueryData(["session"], data);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<SessionInfo>("/api/v1/auth/logout", { method: "POST" }),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(["session"], { authenticated: false, user: null, memberships: [] });
    },
  });
}
