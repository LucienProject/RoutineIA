// Géocodage (Nominatim) et calcul d'itinéraires (OSRM) sur les données OpenStreetMap.
import type { Place, Route, TravelMode, UserLocation } from "../shared/types.js";

// Nominatim exige un User-Agent identifiable : https://operations.osmfoundation.org/policies/nominatim/
const USER_AGENT = "agenda-map-agent-demo/0.1";

// Serveurs OSRM publics de la FOSSGIS, un par mode de déplacement.
const OSRM: Record<TravelMode, string> = {
  driving: "https://routing.openstreetmap.de/routed-car",
  walking: "https://routing.openstreetmap.de/routed-foot",
  cycling: "https://routing.openstreetmap.de/routed-bike",
};

interface NominatimResult {
  display_name: string;
  lat: string;
  lon: string;
}

/**
 * Expressions désignant la position de l'utilisateur, à ne jamais envoyer telles quelles à Nominatim :
 * « ma localisation » y correspond par exemple à un lieu près d'Alger.
 */
const SELF_REFERENCE =
  /^(depuis |de )?(ici|la ou je suis|ou je suis|moi|me|(ma|la) (position|localisation|geolocalisation|location)( actuelle)?|(mon|l) ?(emplacement)( actuel)?|position actuelle|localisation actuelle|emplacement actuel|my (current )?location|current location)$/;

export function isSelfReference(query: string): boolean {
  const normalized = query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // accents
    .replace(/[^a-z' ]/g, " ")
    .replace(/'/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return SELF_REFERENCE.test(normalized);
}

/** Écart (en degrés, ~110 km) autour de l'utilisateur dans lequel Nominatim favorise les résultats. */
const NEAR_SPAN = 1;

export async function searchPlaces(query: string, limit = 3, near?: UserLocation): Promise<Place[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  if (near) {
    // viewbox sans bounded : les lieux proches passent devant, les lieux lointains restent trouvables.
    const { lat, lon } = near;
    url.searchParams.set("viewbox", [lon - NEAR_SPAN, lat + NEAR_SPAN, lon + NEAR_SPAN, lat - NEAR_SPAN].join(","));
  }
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("accept-language", "fr");
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Nominatim a répondu ${res.status}`);
  const results = (await res.json()) as NominatimResult[];
  return results.map((r) => ({ name: r.display_name, lat: Number(r.lat), lon: Number(r.lon) }));
}

export const USER_PLACE_NAME = "Ma position";

/** Trouve un lieu ; « ma position », « ici »… désignent la position fournie par le navigateur. */
export async function geocode(query: string, location?: UserLocation): Promise<Place> {
  if (isSelfReference(query)) {
    if (!location)
      throw new Error(
        "Position de l'utilisateur inconnue (géolocalisation non autorisée dans le navigateur). Demande-lui d'où il part, n'invente pas de lieu.",
      );
    return { name: USER_PLACE_NAME, lat: location.lat, lon: location.lon };
  }
  const [place] = await searchPlaces(query, 1, location);
  if (!place) throw new Error(`Lieu introuvable : « ${query} »`);
  return place;
}

interface OsrmResponse {
  code: string;
  message?: string;
  routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
}

export async function computeRoute(from: Place, to: Place, mode: TravelMode): Promise<Route> {
  const coords = `${from.lon},${from.lat};${to.lon},${to.lat}`;
  const url = `${OSRM[mode]}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  const data = (await res.json()) as OsrmResponse;
  const best = data.routes?.[0];
  if (data.code !== "Ok" || !best) throw new Error(`Calcul d'itinéraire impossible : ${data.message ?? data.code}`);
  return {
    from,
    to,
    mode,
    distanceMeters: best.distance,
    durationSeconds: best.duration,
    geometry: best.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
  };
}
