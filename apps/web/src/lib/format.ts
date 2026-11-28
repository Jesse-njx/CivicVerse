export const TZ = "America/Toronto";

export function fmtDateTime(iso: string, opts: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...opts,
  }).format(new Date(iso));
}

export function fmtDate(iso: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "short", day: "numeric" }).format(new Date(iso));
}

export function fmtTime(iso: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function relTime(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(iso);
}

export const CATEGORY_LABEL: Record<string, string> = {
  community: "Community",
  library: "Library",
  parks: "Parks",
  food_shops: "Food & Shops",
  public_services: "Public Services",
  transit: "Transit",
  accessibility: "Accessibility",
  events: "Events",
  waste: "Waste & Recycling",
  roads: "Roads",
  permits: "Permits",
  community_support: "Community Support",
  recreation: "Recreation",
  town_contacts: "Town Contacts",
  lighting: "Street lighting",
  other: "Other",
  food: "Food",
  shopping: "Shopping",
  services: "Services",
};

export const ISSUE_CATEGORIES = [
  { value: "lighting", label: "Street light" },
  { value: "roads", label: "Road, pothole or sidewalk" },
  { value: "waste", label: "Garbage or litter" },
  { value: "parks", label: "Park, trail or tree" },
  { value: "accessibility", label: "Accessibility or obstruction" },
  { value: "other", label: "Something else" },
];

export const STATUS_ORDER = ["submitted", "acknowledged", "assigned", "in_progress", "resolved", "closed"] as const;
export const STATUS_LABEL: Record<string, string> = {
  submitted: "Submitted",
  acknowledged: "Acknowledged",
  assigned: "Assigned",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
};

export function sourceLabel(v?: string) {
  if (v === "verified") return "Verified official source";
  if (v === "community_data") return "OpenStreetMap community data";
  if (v === "sample") return "Sample (fictional) content";
  return "Source";
}

export function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);
}
