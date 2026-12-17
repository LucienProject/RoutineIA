// Géocodage (Nominatim) et calcul d'itinéraires (Valhalla) sur les données OpenStreetMap.
import type { Place, RoadAvoidance, Route, TravelMode, UserLocation } from "../shared/types.js";

// Nominatim exige un User-Agent identifiable : https://operations.osmfoundation.org/policies/nominatim/
const USER_AGENT = "agenda-map-agent-demo/0.1";

// Serveur Valhalla public de la FOSSGIS. Contrairement à leurs serveurs OSRM, il sait éviter péages et autoroutes.
const VALHALLA = "https://valhalla1.openstreetmap.de/route";
const COSTING: Record<TravelMode, string> = { driving: "auto", walking: "pedestrian", cycling: "bicycle" };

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

interface ValhallaResponse {
  trip?: {
    summary: { length: number; time: number; has_toll?: boolean; has_highway?: boolean; has_ferry?: boolean };
    legs: { shape: string; maneuvers?: { street_names?: string[]; begin_shape_index: number; end_shape_index: number }[] }[];
  };
  error?: string;
  error_code?: number;
}

/** Options Valhalla : exclusions strictes, l'itinéraire échoue s'il ne peut pas les respecter. */
function costingOptions(mode: TravelMode, avoid: RoadAvoidance[]): Record<string, unknown> {
  const has = (a: RoadAvoidance) => avoid.includes(a);
  if (mode === "cycling")
    return {
      ...(has("ferry") && { use_ferry: 0 }),
      // Voies calmes : favorise pistes cyclables, voies vertes et petites routes (préférence, pas interdiction).
      ...(has("busy_roads") && { use_roads: 0 }),
    };
  if (mode !== "driving") return has("ferry") ? { use_ferry: 0 } : {};
  return {
    ...(has("toll") && { exclude_tolls: true }),
    ...(has("motorway") && { exclude_highways: true }),
    ...(has("ferry") && { exclude_ferries: true }),
    ...(has("unpaved") && { exclude_unpaved: true }),
  };
}

/** Décode une polyline Google à 6 décimales (format de Valhalla) en [lat, lon][]. */
function decodePolyline6(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    points.push([lat / 1e6, lon / 1e6]);
  }
  return points;
}

/** Numéro de départementale dans OpenStreetMap : « D 910 », « D910 », « RD 10 ». */
const DEPARTEMENTALE = /^R?D ?\d/;

/** Portions du tracé sur des départementales, d'après les noms de voies des étapes. */
function departementaleSegments(leg: NonNullable<ValhallaResponse["trip"]>["legs"][number], shape: [number, number][]) {
  const segments: [number, number][][] = [];
  for (const m of leg.maneuvers ?? []) {
    if (!(m.street_names ?? []).some((name) => DEPARTEMENTALE.test(name))) continue;
    const part = shape.slice(m.begin_shape_index, m.end_shape_index + 1);
    const last = segments.at(-1);
    // Étapes consécutives : on prolonge le segment au lieu d'en créer un nouveau.
    if (last && part.length && last.at(-1)![0] === part[0][0] && last.at(-1)![1] === part[0][1]) last.push(...part.slice(1));
    else if (part.length > 1) segments.push(part);
  }
  return segments;
}

export async function computeRoute(from: Place, to: Place, mode: TravelMode, avoid: RoadAvoidance[] = []): Promise<Route> {
  const costing = COSTING[mode];
  const res = await fetch(VALHALLA, {
    method: "POST",
    headers: { "content-type": "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify({
      locations: [
        { lat: from.lat, lon: from.lon },
        { lat: to.lat, lon: to.lon },
      ],
      costing,
      costing_options: { [costing]: costingOptions(mode, avoid) },
      units: "kilometers",
      // Les étapes (noms de voies) ne servent qu'à repérer les départementales.
      directions_type: avoid.includes("busy_roads") ? "maneuvers" : "none",
    }),
  });
  const data = (await res.json().catch(() => ({}))) as ValhallaResponse;
  if (!data.trip) {
    if (data.error_code === 442 && avoid.length)
      throw new Error(`Aucun itinéraire possible en évitant : ${avoid.join(", ")}.`);
    throw new Error(`Calcul d'itinéraire impossible : ${data.error ?? `erreur ${res.status}`}`);
  }
  const shapes = data.trip.legs.map((leg) => decodePolyline6(leg.shape));
  return {
    from,
    to,
    mode,
    avoid,
    distanceMeters: data.trip.summary.length * 1000,
    durationSeconds: data.trip.summary.time,
    geometry: shapes.flat(),
    ...(avoid.includes("busy_roads") && {
      departementales: data.trip.legs.flatMap((leg, i) => departementaleSegments(leg, shapes[i])),
    }),
  };
}
