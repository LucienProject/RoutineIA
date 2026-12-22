// Types partagés entre le serveur et l'interface.

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO 8601 : "2026-10-12" (journée entière) ou "2026-10-12T08:00:00" (heure locale) */
  start: string;
  /** ISO 8601, exclusif pour les journées entières (comme FullCalendar) */
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
}

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

/** Lieu public ou commerce trouvé autour d'un point. */
export interface NearbyPlace extends Place {
  /** Identifiant OpenStreetMap (« node/123 ») ou Overture (« overture/… ») */
  id: string;
  /** osm : OpenStreetMap, avec horaires quand ils sont connus. overture : Overture Maps, jamais d'horaires. */
  source: "osm" | "overture";
  distanceMeters: number;
  address?: string;
  /** Horaires au format OpenStreetMap, ex. « Mo-Sa 07:00-20:00 » */
  openingHours?: string;
  /** Ouvert maintenant ? null si inconnu */
  openNow: boolean | null;
  phone?: string;
  website?: string;
}

/** Position de l'utilisateur fournie par le navigateur (API Geolocation). */
export interface UserLocation {
  lat: number;
  lon: number;
  /** Précision en mètres */
  accuracy?: number;
}

export type TravelMode = "driving" | "walking" | "cycling";

/** Types de voies qu'un itinéraire peut éviter. */
export type RoadAvoidance = "motorway" | "toll" | "ferry" | "unpaved" | "busy_roads";

export interface Route {
  from: Place;
  to: Place;
  mode: TravelMode;
  /** Types de voies évités à la demande de l'utilisateur */
  avoid: RoadAvoidance[];
  distanceMeters: number;
  durationSeconds: number;
  /** Tracé [lat, lon][] */
  geometry: [number, number][];
  /** Portions sur des départementales, à mettre en évidence (calculées seulement si busy_roads est demandé) */
  departementales?: [number, number][][];
}

/** Actions que l'agent demande à l'interface d'afficher. */
export type UiAction =
  | { type: "calendar.refresh"; focusDate?: string }
  /** Affiche l'agenda sans modification (consultation du planning). */
  | { type: "calendar.show"; focusDate?: string }
  | { type: "map.route"; route: Route }
  | { type: "map.marker"; place: Place }
  /** Résultats d'une recherche autour d'un point, numérotés comme pour l'agent (1 = le plus proche). */
  | { type: "map.places"; center: Place; label: string; openNow: boolean; places: NearbyPlace[] }
  | { type: "map.clear" };

export interface ChatRequest {
  sessionId: string;
  message: string;
  timeZone?: string;
  model?: string;
  location?: UserLocation;
}

export interface ChatResponse {
  reply: string;
  actions: UiAction[];
}
