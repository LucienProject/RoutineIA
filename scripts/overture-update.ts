// Prépare la base de lieux Overture Maps pour l'Île-de-France : `npm run overture:update [-- AAAA-MM-JJ.N]`.
//
// Overture publie chaque mois ses lieux en GeoParquet sur S3. On n'en garde que les catégories de l'application,
// filtrées pour écarter le déchet mesuré lors de la comparaison avec OpenStreetMap :
//   - lieux signalés fermés ;
//   - lieux venus du seul registre d'entreprises BrightQuery (sociétés, professionnels, pas des commerces) ;
//   - lieux dont le nom ne ressemble pas à la catégorie, sauf fiabilité très élevée ;
//   - doublons (anciens noms d'un même commerce à la même adresse).
// Résultat : data/overture-idf.json, lu par server/overture.ts. Durée : quelques minutes (téléchargement partiel).
import { DuckDBInstance } from "@duckdb/node-api";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CATEGORIES, type OvertureMatch } from "../server/poi.js";
import { OVERTURE_FILE, type OvertureFile } from "../server/overture.js";

/** Île-de-France, avec un peu de marge. */
const BBOX = { west: 1.44, east: 3.56, south: 48.12, north: 49.25 };
const BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com";

/** Fiabilité minimale d'un lieu dont le nom correspond à la catégorie, et d'un lieu sans indice dans son nom. */
const MIN_CONFIDENCE_NAMED = 0.7;
const MIN_CONFIDENCE_UNNAMED = 0.9;

/** Catégories où plusieurs lieux partagent souvent une adresse (centre commercial, centre médical…). */
const SHARED_ADDRESS = new Set(["restaurant", "restauration_rapide", "cafe", "bar", "medecin", "dentiste", "distributeur", "borne_recharge", "ecole", "parking"]);

/**
 * Paris : contour large (périphérique et bois compris) et cœur sûr. Sert à repérer les coordonnées fausses,
 * ex. une boulangerie de Brie-Comte-Robert (77) placée à Châtelet.
 */
const PARIS_OUTER = { west: 2.22, east: 2.47, south: 48.81, north: 48.91 };
const PARIS_CORE = { west: 2.27, east: 2.4, south: 48.83, north: 48.89 };
const inside = (b: typeof BBOX, lat: number, lon: number) => lon >= b.west && lon <= b.east && lat >= b.south && lat <= b.north;

/** Le code postal contredit la position : lieu parisien hors de Paris, ou lieu en plein Paris avec un autre code. */
function misplaced(row: Row): boolean {
  const postcode = row.postcode?.trim().match(/^\d{5}$/)?.[0];
  if (!postcode) return false;
  const parisian = postcode.startsWith("75");
  return (parisian && !inside(PARIS_OUTER, row.lat, row.lon)) || (!parisian && inside(PARIS_CORE, row.lat, row.lon));
}

async function latestRelease(): Promise<string> {
  const res = await fetch(`${BUCKET}/?list-type=2&prefix=release/&delimiter=/`);
  if (!res.ok) throw new Error(`Liste des versions Overture : HTTP ${res.status}`);
  const releases = [...(await res.text()).matchAll(/<Prefix>release\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map((m) => m[1]);
  if (!releases.length) throw new Error("Aucune version Overture trouvée");
  return releases.sort().at(-1)!;
}

const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

interface Row {
  id: string;
  name: string;
  lat: number;
  lon: number;
  confidence: number | null;
  datasets: string[];
  street: string | null;
  city: string | null;
  postcode: string | null;
  phone: string | null;
  website: string | null;
  primary_cat: string | null;
  basic_category: string | null;
}

function matches(m: OvertureMatch, row: Row): boolean {
  return (!!row.primary_cat && !!m.primary?.includes(row.primary_cat)) || (!!m.basic && m.basic === row.basic_category);
}

function kept(m: OvertureMatch, row: Row): boolean {
  const confidence = row.confidence ?? 0;
  if (m.notName?.test(row.name)) return false;
  const named = !!m.name?.test(row.name);
  if (m.nameRequired) return named && confidence >= MIN_CONFIDENCE_NAMED;
  return confidence >= MIN_CONFIDENCE_UNNAMED || (named && confidence >= MIN_CONFIDENCE_NAMED);
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(r|rue)\b\.?/g, "rue")
    .replace(/\bbd\b\.?/g, "boulevard")
    .replace(/\bav\b\.?/g, "avenue")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function main() {
  const release = process.argv[2] ?? (await latestRelease());
  console.log(`Overture ${release}, Île-de-France…`);

  const primaries = [...new Set(Object.values(CATEGORIES).flatMap((c) => c.overture.primary ?? []))];
  const basics = [...new Set(Object.values(CATEGORIES).flatMap((c) => (c.overture.basic ? [c.overture.basic] : [])))];

  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';");
  const started = Date.now();
  const reader = await db.runAndReadAll(`
    SELECT id, names.primary AS name, bbox.ymin AS lat, bbox.xmin AS lon, confidence,
           list_transform(sources, lambda s: s.dataset) AS datasets,
           addresses[1].freeform AS street, addresses[1].locality AS city, addresses[1].postcode AS postcode,
           phones[1] AS phone, websites[1] AS website, taxonomy.primary AS primary_cat, basic_category
    FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=places/type=place/*')
    WHERE bbox.xmin BETWEEN ${BBOX.west} AND ${BBOX.east} AND bbox.ymin BETWEEN ${BBOX.south} AND ${BBOX.north}
      AND names.primary IS NOT NULL
      AND coalesce(operating_status, 'open') NOT IN ('permanently_closed', 'temporarily_closed')
      AND (taxonomy.primary IN (${primaries.map(sql).join(",")}) OR basic_category IN (${basics.map(sql).join(",")}))`);
  const rows = reader.getRowObjectsJS() as unknown as Row[];
  console.log(`${rows.length} lieux candidats lus en ${Math.round((Date.now() - started) / 1000)} s`);

  // Catégorie → clé de doublon → meilleur lieu
  const best = new Map<string, Map<string, Row>>();
  let fromRegistryOnly = 0;
  let wrongPosition = 0;
  for (const row of rows) {
    if (misplaced(row)) {
      wrongPosition++;
      continue;
    }
    if (!row.datasets.some((d) => d !== "Overture" && d !== "BrightQuery")) {
      fromRegistryOnly++;
      continue;
    }
    for (const [key, category] of Object.entries(CATEGORIES)) {
      if (!matches(category.overture, row) || !kept(category.overture, row)) continue;
      const address = row.street && /\d/.test(row.street) ? `${row.postcode ?? ""} ${normalize(row.street)}` : null;
      // Sans adresse, ou quand une adresse est souvent partagée : même nom à ~10 m près.
      const dedupe =
        address && !SHARED_ADDRESS.has(key)
          ? address
          : `${normalize(row.name)}@${row.lat.toFixed(4)},${row.lon.toFixed(4)}`;
      const byKey = best.get(key) ?? best.set(key, new Map()).get(key)!;
      const current = byKey.get(dedupe);
      if (!current || (row.confidence ?? 0) > (current.confidence ?? 0)) byKey.set(dedupe, row);
    }
  }

  // Un lieu peut appartenir à plusieurs catégories (bar-tabac) : une seule entrée, plusieurs catégories.
  const places = new Map<string, { row: Row; categories: Set<string> }>();
  for (const [key, byKey] of best)
    for (const row of byKey.values()) {
      const entry = places.get(row.id) ?? places.set(row.id, { row, categories: new Set() }).get(row.id)!;
      entry.categories.add(key);
    }

  const file: OvertureFile = {
    release,
    generatedAt: new Date().toISOString(),
    places: [...places.values()].map(({ row, categories }) => [
      row.id,
      row.name,
      Math.round(row.lat * 1e6) / 1e6,
      Math.round(row.lon * 1e6) / 1e6,
      [...categories].join(","),
      Math.round((row.confidence ?? 0) * 100) / 100,
      [row.street, [row.postcode, row.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
      row.phone,
      row.website,
    ]),
  };
  mkdirSync(path.dirname(OVERTURE_FILE), { recursive: true });
  writeFileSync(OVERTURE_FILE, JSON.stringify(file));

  console.log(`${fromRegistryOnly} écartés (registre d'entreprises seul), ${wrongPosition} (code postal contraire à la position)`);
  for (const [key, byKey] of [...best].sort((a, b) => b[1].size - a[1].size)) console.log(`  ${key.padEnd(20)} ${byKey.size}`);
  console.log(`${file.places.length} lieux écrits dans ${path.relative(process.cwd(), OVERTURE_FILE)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
