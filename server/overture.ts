// Lieux Overture Maps (Île-de-France), préparés par `npm run overture:update`, pour compléter OpenStreetMap.
// Overture recense beaucoup plus de commerces mais n'a pas d'horaires : ses lieux restent « horaires inconnus ».
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Place } from "../shared/types.js";
import { distanceMeters } from "./distance.js";

export const OVERTURE_FILE = path.resolve("data/overture-idf.json");

/** [id, nom, lat, lon, catégories séparées par des virgules, fiabilité, adresse, téléphone, site] */
type Row = [string, string, number, number, string, number, string | null, string | null, string | null];

export interface OvertureFile {
  release: string;
  generatedAt: string;
  places: Row[];
}

export interface OverturePlace {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Fiabilité Overture, de 0 à 1 */
  confidence: number;
  address?: string;
  phone?: string;
  website?: string;
}

/** Grille de ~1 km : catégorie → case → lieux. */
const CELL = 0.01;
const cellKey = (lat: number, lon: number) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;
let index: Map<string, Map<string, OverturePlace[]>> | null = null;

function load(): Map<string, Map<string, OverturePlace[]>> {
  if (index) return index;
  index = new Map();
  if (!existsSync(OVERTURE_FILE)) {
    console.warn("[overture] data/overture-idf.json absent : recherche sur OpenStreetMap seul (npm run overture:update pour l'ajouter)");
    return index;
  }
  const file = JSON.parse(readFileSync(OVERTURE_FILE, "utf8")) as OvertureFile;
  for (const [id, name, lat, lon, categories, confidence, address, phone, website] of file.places) {
    const place: OverturePlace = { id, name, lat, lon, confidence, address: address ?? undefined, phone: phone ?? undefined, website: website ?? undefined };
    for (const category of categories.split(",")) {
      const cells = index.get(category) ?? index.set(category, new Map()).get(category)!;
      const key = cellKey(lat, lon);
      (cells.get(key) ?? cells.set(key, []).get(key)!).push(place);
    }
  }
  console.log(`[overture] ${file.places.length} lieux chargés (version ${file.release})`);
  return index;
}

/** Lieux Overture d'une catégorie dans un rayon autour d'un point. */
export function overtureNearby(category: string, center: Place, radius: number): OverturePlace[] {
  const cells = load().get(category);
  if (!cells) return [];
  const dLat = radius / 111_320;
  const dLon = radius / (111_320 * Math.cos((center.lat * Math.PI) / 180));
  const found: OverturePlace[] = [];
  for (let i = Math.floor((center.lat - dLat) / CELL); i <= Math.floor((center.lat + dLat) / CELL); i++)
    for (let j = Math.floor((center.lon - dLon) / CELL); j <= Math.floor((center.lon + dLon) / CELL); j++)
      for (const place of cells.get(`${i}:${j}`) ?? []) if (distanceMeters(center, place) <= radius) found.push(place);
  return found;
}
