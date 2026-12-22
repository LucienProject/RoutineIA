// Recherche de lieux publics et commerces autour d'un point, par catégorie.
// Source principale : Overpass (OpenStreetMap, avec horaires). Secours : Photon (rapide, sans horaires).
// Complément : Overture Maps (Île-de-France), qui ajoute les commerces absents d'OpenStreetMap, sans horaires.
import opening_hours from "opening_hours";
import type { NearbyPlace, Place } from "../shared/types.js";
import { distanceMeters } from "./distance.js";
import { overtureNearby, type OverturePlace } from "./overture.js";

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
  /** Correspondance dans la base de lieux Overture Maps (voir server/overture.ts) */
  overture: OvertureMatch;
}

/**
 * Lieux Overture retenus pour une catégorie. Overture mélange de vrais commerces, des doublons et du hors-sujet
 * (registre d'entreprises) : un lieu n'est gardé que si son nom ressemble à la catégorie ou si sa fiabilité est très élevée.
 */
export interface OvertureMatch {
  /** Valeurs de taxonomy.primary */
  primary?: string[];
  /** Valeur de basic_category, pour les familles très découpées (restaurants, bars) */
  basic?: string;
  /** Nom typique de la catégorie */
  name?: RegExp;
  /** Le nom DOIT correspondre (catégorie trop mélangée chez Overture) */
  nameRequired?: boolean;
  /** Nom qui exclut le lieu, même très fiable */
  notName?: RegExp;
}

export const CATEGORIES: Record<string, Category> = {
  boulangerie: { label: "boulangeries", tags: ["shop=bakery"], word: "boulangerie", radius: 800,
    overture: { primary: ["bakery"], name: /boulang|fournil|\bpains?\b|baguette|bakery/i } },
  patisserie: { label: "pâtisseries", tags: ["shop=pastry"], word: "pâtisserie", radius: 1000,
    overture: { primary: ["dessert_shop", "custom_cakes_shop"], name: /p[aâ]tiss|g[aâ]teau|cake/i } },
  boucherie: { label: "boucheries", tags: ["shop=butcher"], word: "boucherie", radius: 1000,
    overture: { primary: ["butcher_shop"], name: /boucher|viande|charcut|halal|volaill/i } },
  fromagerie: { label: "fromageries", tags: ["shop=cheese"], word: "fromagerie", radius: 1500,
    overture: { primary: ["cheese_shop"], name: /fromag|cr[eè]merie|chees/i } },
  primeur: { label: "primeurs", tags: ["shop=greengrocer"], word: "primeur", radius: 1000,
    overture: { primary: ["produce_store", "greengrocer"], name: /primeur|fruits?|l[eé]gumes|maraich/i } },
  supermarche: { label: "supermarchés", tags: ["shop=supermarket"], word: "supermarché", radius: 1500,
    // grocery_store mélange supermarchés et épiceries : seules les enseignes connues passent.
    overture: { primary: ["grocery_store", "discount_store"], nameRequired: true,
      name: /supermarch|hypermarch|carrefour|monoprix|franprix|auchan|leclerc|intermarch|lidl|aldi|casino|super u|\bu express|g20|naturalia|biocoop|picard|netto|leader price|grand frais|la vie claire|bio c'? ?bon/i } },
  superette: { label: "supérettes", tags: ["shop=convenience"], word: "supérette", radius: 800,
    overture: { primary: ["convenience_store"], name: /sup[eé]rette|alimentation|[eé]picerie|8 ?(à|a) ?huit|proxi|vival|spar|coccinelle|diagonal|carrefour city|carrefour express/i } },
  marche: { label: "marchés", tags: ["amenity=marketplace"], word: "marché", radius: 2000,
    overture: { primary: ["farmers_market", "market"], name: /march[eé]/i, nameRequired: true } },
  restaurant: { label: "restaurants", tags: ["amenity=restaurant"], word: "restaurant", radius: 500,
    overture: { basic: "restaurant" } },
  restauration_rapide: { label: "restaurations rapides", tags: ["amenity=fast_food"], word: "fast food", radius: 800,
    overture: { primary: ["fast_food_restaurant"], name: /kebab|burger|tacos|mcdonald|kfc|quick|subway|five guys|pizza|sandwich|snack|food/i } },
  cafe: { label: "cafés", tags: ["amenity=cafe"], word: "café", radius: 500,
    overture: { primary: ["cafe", "coffee_shop"], name: /caf[eé]|coffee|espresso|starbucks/i } },
  bar: { label: "bars", tags: ["amenity=bar", "amenity=pub"], word: "bar", radius: 500,
    overture: { basic: "bar", name: /\bbar\b|\bpub\b|brasserie|cave|wine|beer|bi[eè]re|cocktail/i } },
  tabac: { label: "tabacs", tags: ["shop=tobacco"], word: "tabac", radius: 800,
    overture: { primary: ["tobacco_shop", "bar_tabac"], name: /tabac/i } },
  pharmacie: { label: "pharmacies", tags: ["amenity=pharmacy"], word: "pharmacie", radius: 1000,
    // Les vraies pharmacies portent presque toujours « pharmacie » ; le reste est du hors-sujet (labos, marques…).
    overture: { primary: ["pharmacy"], name: /pharma/i, nameRequired: true, notName: /para ?pharma/i } },
  hopital: { label: "hôpitaux", tags: ["amenity=hospital"], word: "hôpital", radius: 5000,
    overture: { primary: ["hospital", "childrens_hospital", "specialty_hospital"], name: /h[oô]pital|hospital|clinique|centre hospitalier|\bch\b|\bchu\b|\bap-hp\b/i, nameRequired: true } },
  medecin: { label: "médecins", tags: ["amenity=doctors", "healthcare=doctor"], word: "médecin", radius: 1500,
    overture: { primary: ["doctors_office", "family_practice"], name: /\bdr\b|docteur|m[eé]decin|cabinet|centre m[eé]dical|sant[eé]/i } },
  dentiste: { label: "dentistes", tags: ["amenity=dentist"], word: "dentiste", radius: 1500,
    overture: { primary: ["dental_clinic", "general_dentistry", "pediatric_dentistry"], name: /dentist|dentaire|\bdr\b|docteur|cabinet/i } },
  veterinaire: { label: "vétérinaires", tags: ["amenity=veterinary"], word: "vétérinaire", radius: 3000,
    overture: { primary: ["veterinarian", "animal_hospital", "veterinary_care"], name: /v[eé]t[eé]rinai|clinique|\bvet\b/i } },
  distributeur: { label: "distributeurs de billets", tags: ["amenity=atm"], word: "distributeur", radius: 800,
    overture: { primary: ["atm"], name: /distributeur|\bdab\b|atm|banque|cr[eé]dit|bnp|soci[eé]t[eé] g[eé]n[eé]rale|lcl|caisse|poste/i } },
  banque: { label: "banques", tags: ["amenity=bank"], word: "banque", radius: 1000,
    overture: { primary: ["bank", "bank_or_credit_union"], name: /banque|bank|cr[eé]dit|bnp|soci[eé]t[eé] g[eé]n[eé]rale|lcl|caisse d'[eé]pargne|cic\b|hsbc|boursorama|bred/i } },
  poste: { label: "bureaux de poste", tags: ["amenity=post_office"], word: "poste", radius: 2000,
    overture: { primary: ["post_office"], name: /poste/i, nameRequired: true } },
  station_service: { label: "stations-service", tags: ["amenity=fuel"], word: "station service", radius: 5000,
    overture: { primary: ["gas_station", "fueling_station"], name: /station|total|esso|shell|\bbp\b|avia|carrefour|leclerc|intermarch|auchan|relais/i } },
  borne_recharge: { label: "bornes de recharge", tags: ["amenity=charging_station"], word: "borne de recharge", radius: 3000,
    overture: { primary: ["ev_charging_station"], name: /borne|recharge|charg|tesla|ionity|izivia|freshmile|electra|belib/i } },
  parking: { label: "parkings", tags: ["amenity=parking"], word: "parking", radius: 1000,
    overture: { primary: ["parking", "parking_garage", "parking_lot"], name: /parking|indigo|saemes|effia|onepark|zenpark/i } },
  velos_libre_service: { label: "stations de vélos en libre-service", tags: ["amenity=bicycle_rental"], word: "vélo", radius: 800,
    overture: { primary: ["bike_rental"], name: /v[eé]lib|v[eé]lo|bike/i } },
  toilettes: { label: "toilettes publiques", tags: ["amenity=toilets"], word: "toilettes", radius: 800,
    overture: { primary: ["public_restroom"], name: /toilette|sanisette|wc/i } },
  police: { label: "commissariats", tags: ["amenity=police"], word: "police", radius: 3000,
    overture: { primary: ["police_station"], name: /police|commissariat|gendarmerie/i, nameRequired: true } },
  ecole: { label: "écoles", tags: ["amenity=school"], word: "école", radius: 1500,
    overture: { primary: ["school", "elementary_school", "middle_school", "high_school", "public_school", "private_school"], name: /[eé]cole|coll[eè]ge|lyc[eé]e|groupe scolaire/i, nameRequired: true } },
  parc: { label: "parcs", tags: ["leisure=park"], word: "parc", radius: 1500,
    overture: { primary: ["park"], name: /parc|jardin|square|bois|park/i, nameRequired: true } },
  cinema: { label: "cinémas", tags: ["amenity=cinema"], word: "cinéma", radius: 3000,
    overture: { primary: ["movie_theater"], name: /cin[eé]|path[eé]|gaumont|ugc|mk2|cgr|megarama|studio|max linder|grand rex/i, nameRequired: true } },
  musee: { label: "musées", tags: ["tourism=museum"], word: "musée", radius: 3000,
    overture: { primary: ["museum", "art_museum", "history_museum", "science_museum", "contemporary_art_museum", "modern_art_museum", "design_museum", "childrens_museum", "photography_museum"], name: /mus[eé]e|museum|fondation|galerie|maison/i } },
  hotel: { label: "hôtels", tags: ["tourism=hotel"], word: "hôtel", radius: 1500,
    overture: { primary: ["hotel"], name: /h[oô]tel|ibis|novotel|mercure|kyriad|campanile|b&b|holiday inn|hilton|marriott|best western|residence/i } },
  librairie: { label: "librairies", tags: ["shop=books"], word: "librairie", radius: 1500,
    overture: { primary: ["bookstore", "used_bookstore", "comic_books_store"], name: /librair|livre|book|bd\b|bouquin|fnac|gibert/i, nameRequired: true } },
  fleuriste: { label: "fleuristes", tags: ["shop=florist"], word: "fleuriste", radius: 1500,
    overture: { primary: ["florist", "flowers_and_gifts_store"], name: /fleur|flor|monceau|interflora|bouquet/i } },
  coiffeur: { label: "coiffeurs", tags: ["shop=hairdresser"], word: "coiffeur", radius: 800,
    overture: { primary: ["hair_salon", "barber", "hair_stylist"], name: /coiff|barb|hair|cheveu|salon|dessange|franck provost|jean louis david|saint algue|tchip/i } },
};

export const MAX_RADIUS = 20_000;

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
            source: "osm" as const,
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
        source: "osm" as const,
      };
    })
    .filter((p) => p.distanceMeters <= radius);
}

// --- Fusion avec Overture ---

/** Mots trop courants pour distinguer deux commerces (« Boulangerie du Marché » ≈ « Au Marché »). */
const NAME_NOISE =
  /\b(boulangerie|patisserie|pharmacie|restaurant|cafe|bar|hotel|librairie|boucherie|fromagerie|la|le|les|l|de|du|des|d|et|au|aux|chez|sarl|sas|paris)\b/g;

function nameKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(NAME_NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sameName(a: string, b: string): boolean {
  const [x, y] = [nameKey(a), nameKey(b)];
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

/** Deux lieux de même catégorie à moins de 25 m sont le même ; jusqu'à 80 m s'ils ont le même nom. */
const SAME_PLACE_METERS = 25;
const SAME_NAME_METERS = 80;

/**
 * Ajoute aux lieux OpenStreetMap ceux d'Overture qu'il n'a pas. Un lieu présent des deux côtés garde la fiche
 * OpenStreetMap (horaires), complétée par Overture (adresse, téléphone, site) si elle en manque.
 */
function mergeOverture(osm: Omit<NearbyPlace, "openNow">[], overture: OverturePlace[], center: Place) {
  const added: Omit<NearbyPlace, "openNow">[] = [];
  // Les plus fiables d'abord : entre deux fiches Overture du même lieu (ancien nom…), la meilleure reste.
  for (const o of [...overture].sort((a, b) => b.confidence - a.confidence)) {
    const twin = [...osm, ...added].find((p) => {
      const d = distanceMeters(p, o);
      return d <= SAME_PLACE_METERS || (d <= SAME_NAME_METERS && sameName(p.name, o.name));
    });
    if (twin) {
      if (twin.source === "overture") continue;
      twin.address ??= o.address;
      twin.phone ??= o.phone;
      twin.website ??= o.website;
      continue;
    }
    added.push({
      id: `overture/${o.id}`,
      name: o.name,
      lat: o.lat,
      lon: o.lon,
      distanceMeters: distanceMeters(center, o),
      address: o.address,
      phone: o.phone,
      website: o.website,
      source: "overture",
    });
  }
  return { places: [...osm, ...added], added: added.length };
}

// --- Recherche ---

export interface NearbySearch {
  places: NearbyPlace[];
  /** Nombre de lieux trouvés dans le rayon, avant filtre « ouvert » et limite */
  found: number;
  radius: number;
  source: "overpass" | "photon";
  /** Lieux ajoutés par Overture (absents d'OpenStreetMap), sans horaires */
  overtureAdded: number;
  /** Lieux écartés par « ouvert maintenant » faute d'horaires connus */
  unknownHours: number;
  /** « Ouvert maintenant » demandé mais impossible à vérifier : la source de secours n'a pas les horaires */
  hoursUnavailable: boolean;
}

const CACHE_MS = 5 * 60_000;
interface CacheEntry {
  at: number;
  places: Omit<NearbyPlace, "openNow">[];
  source: NearbySearch["source"];
  overtureAdded: number;
}
const cache = new Map<string, CacheEntry>();

async function fetchPlaces(key: string, category: Category, center: Place, radius: number) {
  const cacheKey = `${key}|${center.lat.toFixed(4)}|${center.lon.toFixed(4)}|${radius}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  let osm: Omit<NearbyPlace, "openNow">[];
  let source: NearbySearch["source"];
  try {
    [osm, source] = [await overpass(category, center, radius), "overpass"];
  } catch (err) {
    console.warn(`[poi] ${(err as Error).message} → secours Photon`);
    [osm, source] = [await photon(category, center, radius), "photon"];
  }
  const { places, added } = mergeOverture(osm, overtureNearby(key, center, radius), center);
  const entry: CacheEntry = { at: Date.now(), places, source, overtureAdded: added };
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
    const { places, source, overtureAdded } = await fetchPlaces(options.category, category, options.center, radius);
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
        overtureAdded,
        unknownHours: options.openNow && !hoursUnavailable ? withState.filter((p) => p.openNow === null).length : 0,
        hoursUnavailable,
      };
    }
    radius = Math.min(radius * 3, MAX_RADIUS);
  }
}
