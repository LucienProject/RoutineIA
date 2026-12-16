// Géocodage (Nominatim) et calcul d'itinéraires (OSRM) sur les données OpenStreetMap.
import type { Place, Route, TravelMode } from "../shared/types.js";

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

export async function searchPlaces(query: string, limit = 3): Promise<Place[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("accept-language", "fr");
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Nominatim a répondu ${res.status}`);
  const results = (await res.json()) as NominatimResult[];
  return results.map((r) => ({ name: r.display_name, lat: Number(r.lat), lon: Number(r.lon) }));
}

export async function geocode(query: string): Promise<Place> {
  const [place] = await searchPlaces(query, 1);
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
