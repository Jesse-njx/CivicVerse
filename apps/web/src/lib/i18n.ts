import { useUI } from "../state/ui";

/** UI chrome strings only. Official service text is never machine-translated here. */
const fr: Record<string, string> = {
  Home: "Accueil",
  Explore: "Explorer",
  Services: "Services",
  Events: "Événements",
  "Local Businesses": "Commerces locaux",
  Businesses: "Commerces",
  Report: "Signaler",
  "My Requests": "Mes demandes",
  Assistant: "Assistant",
  Accessibility: "Accessibilité",
  "Your town, one place.": "Votre village, un seul endroit.",
  "What are you looking for today?": "Que cherchez-vous aujourd'hui ?",
  "Explore town": "Explorer le village",
  "Find a service": "Trouver un service",
  "Report an issue": "Signaler un problème",
  "Today in Town": "Aujourd'hui au village",
  Search: "Rechercher",
  "Sample role": "Rôle d'exemple",
  "Sign out": "Se déconnecter",
  "Demo portal - not sent to municipal authorities": "Portail de démonstration - rien n'est transmis aux autorités municipales",
  "Ask a question": "Poser une question",
  "Show on map": "Voir sur la carte",
  "List view": "Vue en liste",
  "Map view": "Vue carte",
  Sources: "Sources",
  "Official text is in English": "Le texte officiel est en anglais",
};

export function useT() {
  const locale = useUI((s) => s.locale);
  return (key: string) => (locale === "fr" ? (fr[key] ?? key) : key);
}
