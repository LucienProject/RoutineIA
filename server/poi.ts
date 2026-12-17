// Recherche de lieux publics et commerces autour d'un point, par catégorie OpenStreetMap.
// Source principale : Overpass (exhaustif, avec horaires). Secours : Photon (rapide, sans horaires).
import opening_hours from "opening_hours";
import type { NearbyPlace, Place } from "../shared/types.js";

const USER_AGENT = "agenda-map-agent-demo/0.1";

interface Category {
  /** Nom au pluriel, pour les réponses et la carte */
  label: string;
  /** Étiquettes OSM « clé=valeur » */
  tags: string[];
  /** Mot cherché par Photon, qui a besoin d'un texte en plus de l'étiquette */
  word: string;
  /** Rayon de recherche par défaut, en mètres */
  radius: number;
}

export const CATEGORIES: Record<string, Category> = {
  boulangerie: { label: "boulangeries", tags: ["shop=bakery"], word: "boulangerie", radius: 800 },
  patisserie: { label: "pâtisseries", tags: ["shop=pastry"], word: "pâtisserie", radius: 1000 },
  boucherie: { label: "boucheries", tags: ["shop=butcher"], word: "boucherie", radius: 1000 },
  fromagerie: { label: "fromageries", tags: ["shop=cheese"], word: "fromagerie", radius: 1500 },
  primeur: { label: "primeurs", tags: ["shop=greengrocer"], word: "primeur", radius: 1000 },
  supermarche: { label: "supermarchés", tags: ["shop=supermarket"], word: "supermarché", radius: 1500 },
  superette: { label: "supérettes", tags: ["shop=convenience"], word: "supérette", radius: 800 },
  marche: { label: "marchés", tags: ["amenity=marketplace"], word: "marché", radius: 2000 },
  restaurant: { label: "restaurants", tags: ["amenity=restaurant"], word: "restaurant", radius: 500 },
  restauration_rapide: { label: "restaurations rapides", tags: ["amenity=fast_food"], word: "fast food", radius: 800 },
  cafe: { label: "cafés", tags: ["amenity=cafe"], word: "café", radius: 500 },
  bar: { label: "bars", tags: ["amenity=bar", "amenity=pub"], word: "bar", radius: 500 },
  tabac: { label: "tabacs", tags: ["shop=tobacco"], word: "tabac", radius: 800 },
  pharmacie: { label: "pharmacies", tags: ["amenity=pharmacy"], word: "pharmacie", radius: 1000 },
  hopital: { label: "hôpitaux", tags: ["amenity=hospital"], word: "hôpital", radius: 5000 },
  medecin: { label: "médecins", tags: ["amenity=doctors", "healthcare=doctor"], word: "médecin", radius: 1500 },
  dentiste: { label: "dentistes", tags: ["amenity=dentist"], word: "dentiste", radius: 1500 },
  veterinaire: { label: "vétérinaires", tags: ["amenity=veterinary"], word: "vétérinaire", radius: 3000 },
  distributeur: { label: "distributeurs de billets", tags: ["amenity=atm"], word: "distributeur", radius: 800 },
  banque: { label: "banques", tags: ["amenity=bank"], word: "banque", radius: 1000 },
  poste: { label: "bureaux de poste", tags: ["amenity=post_office"], word: "poste", radius: 2000 },
  station_service: { label: "stations-service", tags: ["amenity=fuel"], word: "station service", radius: 5000 },
  borne_recharge: { label: "bornes de recharge", tags: ["amenity=charging_station"], word: "borne de recharge", radius: 3000 },
  parking: { label: "parkings", tags: ["amenity=parking"], word: "parking", radius: 1000 },
  velos_libre_service: { label: "stations de vélos en libre-service", tags: ["amenity=bicycle_rental"], word: "vélo", radius: 800 },
  toilettes: { label: "toilettes publiques", tags: ["amenity=toilets"], word: "toilettes", radius: 800 },
  police: { label: "commissariats", tags: ["amenity=police"], word: "police", radius: 3000 },
  ecole: { label: "écoles", tags: ["amenity=school"], word: "école", radius: 1500 },
  parc: { label: "parcs", tags: ["leisure=park"], word: "parc", radius: 1500 },
  cinema: { label: "cinémas", tags: ["amenity=cinema"], word: "cinéma", radius: 3000 },
  musee: { label: "musées", tags: ["tourism=museum"], word: "musée", radius: 3000 },
  hotel: { label: "hôtels", tags: ["tourism=hotel"], word: "hôtel", radius: 1500 },
  librairie: { label: "librairies", tags: ["shop=books"], word: "librairie", radius: 1500 },
  fleuriste: { label: "fleuristes", tags: ["shop=florist"], word: "fleuriste", radius: 1500 },
  coiffeur: { label: "coiffeurs", tags: ["shop=hairdresser"], word: "coiffeur", radius: 800 },
};

export const MAX_RADIUS = 20_000;

// --- Distances ---

function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(h)));
}

// --- Horaires ---

/**
 * opening_hours lit l'heure locale de la machine : on lui donne une date dont l'heure « murale »
 * est celle du fuseau de l'utilisateur.
 */
function wallClock(timeZone: string, now = new Date()): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  );
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

/** Ouvert à cet instant ? null si les horaires sont absents, illisibles ou incertains. */
function isOpen(hours: string | undefined, at: Place, now: Date): boolean | null {
  if (!hours) return null;
  try {
    // Le pays sert aux jours fériés (PH) ; l'application vise la France.
    const oh = new opening_hours(hours, { lat: String(at.lat), lon: String(at.lon), address: { country_code: "fr" } });
    return oh.getUnknown(now) ? null : oh.getState(now);
  } catch {
    return null;
  }
}

// --- Overpass ---

const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const OVERPASS_TIMEOUT_MS = 10_000;
/** Après une panne de tous les serveurs, on ne les réessaie pas avant ce délai (disjoncteur). */
const OVERPASS_RETRY_AFTER_MS = 3 * 60_000;
let overpassDownUntil = 0;

interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

function address(tags: Record<string, string>): string | undefined {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const line = [street, tags["addr:city"]].filter(Boolean).join(", ");
  return line || undefined;
}

async function overpass(category: Category, center: Place, radius: number): Promise<Omit<NearbyPlace, "openNow">[]> {
  if (Date.now() < overpassDownUntil) throw new Error("en panne il y a moins de 3 minutes, pas de nouvel essai");
  const filters = category.tags
    .map((tag) => {
      const [key, value] = tag.split("=");
      return `nwr(around:${radius},${center.lat},${center.lon})["${key}"="${value}"];`;
    })
    .join("");
  const query = `[out:json][timeout:10];(${filters});out center tags 300;`;
  const errors: string[] = [];
  for (const server of OVERPASS_SERVERS) {
    try {
      const res = await fetch(server, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      // Les serveurs surchargés répondent parfois 200 avec une page d'erreur XML ou HTML.
      if (!text.startsWith("{")) throw new Error("réponse invalide");
      const data = JSON.parse(text) as { elements: OverpassElement[]; remark?: string };
      if (data.remark?.includes("runtime error")) throw new Error(data.remark);
      return data.elements.flatMap((e) => {
        const lat = e.lat ?? e.center?.lat;
        const lon = e.lon ?? e.center?.lon;
        if (lat === undefined || lon === undefined) return [];
        const tags = e.tags ?? {};
        return [
          {
            id: `${e.type}/${e.id}`,
            name: tags.name ?? tags.brand ?? `${category.word[0].toUpperCase()}${category.word.slice(1)} (sans nom)`,
            lat,
            lon,
            distanceMeters: distanceMeters(center, { lat, lon }),
            address: address(tags),
            openingHours: tags.opening_hours,
            phone: tags.phone ?? tags["contact:phone"],
            website: tags.website ?? tags["contact:website"],
          },
        ];
      });
    } catch (err) {
      errors.push(`${new URL(server).host} : ${(err as Error).message}`);
    }
  }
  overpassDownUntil = Date.now() + OVERPASS_RETRY_AFTER_MS;
  throw new Error(`Overpass indisponible (${errors.join(" ; ")})`);
}

// --- Photon (secours) ---

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
  };
}

async function photon(category: Category, center: Place, radius: number): Promise<Omit<NearbyPlace, "openNow">[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", category.word);
  for (const tag of category.tags) url.searchParams.append("osm_tag", tag.replace("=", ":"));
  url.searchParams.set("lat", String(center.lat));
  url.searchParams.set("lon", String(center.lon));
  url.searchParams.set("location_bias_scale", "0.1");
  url.searchParams.set("zoom", "16");
  url.searchParams.set("limit", "50");
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Photon a répondu ${res.status}`);
  const { features } = (await res.json()) as { features: PhotonFeature[] };
  return features
    .map((f) => {
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties;
      const street = [p.housenumber, p.street].filter(Boolean).join(" ");
      return {
        id: `${p.osm_type ?? "?"}/${p.osm_id ?? `${lat},${lon}`}`,
        name: p.name ?? category.word,
        lat,
        lon,
        distanceMeters: distanceMeters(center, { lat, lon }),
        address: [street, p.city].filter(Boolean).join(", ") || undefined,
      };
    })
    .filter((p) => p.distanceMeters <= radius);
}

// --- Recherche ---

export interface NearbySearch {
  places: NearbyPlace[];
  /** Nombre de lieux trouvés dans le rayon, avant filtre « ouvert » et limite */
  found: number;
  radius: number;
  source: "overpass" | "photon";
  /** Lieux écartés par « ouvert maintenant » faute d'horaires connus */
  unknownHours: number;
  /** « Ouvert maintenant » demandé mais impossible à vérifier : la source de secours n'a pas les horaires */
  hoursUnavailable: boolean;
}

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { at: number; places: Omit<NearbyPlace, "openNow">[]; source: NearbySearch["source"] }>();

async function fetchPlaces(key: string, category: Category, center: Place, radius: number) {
  const cacheKey = `${key}|${center.lat.toFixed(4)}|${center.lon.toFixed(4)}|${radius}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  let entry: { at: number; places: Omit<NearbyPlace, "openNow">[]; source: NearbySearch["source"] };
  try {
    entry = { at: Date.now(), places: await overpass(category, center, radius), source: "overpass" };
  } catch (err) {
    console.warn(`[poi] ${(err as Error).message} → secours Photon`);
    entry = { at: Date.now(), places: await photon(category, center, radius), source: "photon" };
  }
  cache.set(cacheKey, entry);
  return entry;
}

export async function searchNearby(options: {
  category: string;
  center: Place;
  radius?: number;
  openNow?: boolean;
  limit?: number;
  timeZone: string;
}): Promise<NearbySearch> {
  const category = CATEGORIES[options.category];
  if (!category) throw new Error(`Catégorie inconnue : ${options.category}`);
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 20);
  let radius = Math.min(Math.max(options.radius ?? category.radius, 100), MAX_RADIUS);
  const now = wallClock(options.timeZone);

  // Rien dans le rayon : on l'élargit (jusqu'à deux fois) avant d'abandonner.
  for (let attempt = 0; ; attempt++) {
    const { places, source } = await fetchPlaces(options.category, category, options.center, radius);
    const withState = places
      .map((p) => ({ ...p, openNow: isOpen(p.openingHours, p, now) }))
      .sort((a, b) => a.distanceMeters - b.distanceMeters);
    // Sans horaires (source de secours), filtrer « ouvert » écarterait tout : on renvoie les plus proches, non vérifiés.
    const hoursUnavailable = options.openNow === true && source === "photon";
    const kept = options.openNow && !hoursUnavailable ? withState.filter((p) => p.openNow === true) : withState;
    const pointless = places.length > 0 && kept.length === 0 && hoursUnavailable;
    if (kept.length > 0 || pointless || attempt === 2 || radius >= MAX_RADIUS) {
      return {
        places: kept.slice(0, limit),
        found: places.length,
        radius,
        source,
        unknownHours: options.openNow && !hoursUnavailable ? withState.filter((p) => p.openNow === null).length : 0,
        hoursUnavailable,
      };
    }
    radius = Math.min(radius * 3, MAX_RADIUS);
  }
}
