// Panneau carte (Leaflet + tuiles OpenStreetMap).
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { NearbyPlace, Place, Route, UserLocation } from "../shared/types";

let map: L.Map;
let layer: L.LayerGroup;
/** Cadre de ce qui est affiché, pour recadrer quand le panneau change de taille. */
let focus: L.LatLngBounds | null = null;
let info: HTMLElement;
/** Point « Vous êtes ici », dans sa propre couche : il reste quand la carte est effacée. */
let userLayer: L.LayerGroup;

// Marge basse plus grande : la fiche de l'itinéraire recouvre le bas de la carte.
const FIT: L.FitBoundsOptions = { paddingTopLeft: [40, 40], paddingBottomRight: [40, 120] };

const MODE_LABEL = { driving: "En voiture", walking: "À pied", cycling: "À vélo" } as const;
const AVOID_LABEL = { motorway: "sans autoroute", toll: "sans péage", ferry: "sans ferry", unpaved: "sans chemin non goudronné", busy_roads: "par voies calmes" } as const;
const DEPARTEMENTALE_COLOR = "#d9822b";

const pin = (color: string) =>
  L.divIcon({
    className: "pin",
    html: `<span style="background:${color}"></span>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });

export function initMap(el: HTMLElement, infoEl: HTMLElement): void {
  info = infoEl;
  map = L.map(el).setView([46.6, 2.4], 6); // France
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">contributeurs OpenStreetMap</a>, lieux complétés par <a href="https://overturemaps.org">Overture Maps</a>',
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  userLayer = L.layerGroup().addTo(map);
  // La largeur du panneau change quand l'agenda s'ouvre ou se ferme à côté.
  new ResizeObserver(() => {
    map.invalidateSize();
    if (focus) map.fitBounds(focus, FIT);
  }).observe(el);
}

function shortName(place: Place): string {
  return place.name.split(",").slice(0, 2).join(",");
}

export function showUserLocation(location: UserLocation): void {
  userLayer.clearLayers();
  const at = L.latLng(location.lat, location.lon);
  if (location.accuracy)
    L.circle(at, { radius: location.accuracy, color: "#2f6fd6", weight: 0, fillOpacity: 0.12, interactive: false }).addTo(userLayer);
  L.circleMarker(at, { radius: 7, color: "#fff", weight: 2, fillColor: "#2f6fd6", fillOpacity: 1 })
    .bindPopup("Vous êtes ici")
    .addTo(userLayer);
  // Sans rien d'autre à montrer, la carte se centre sur l'utilisateur plutôt que sur toute la France.
  if (!focus) map.setView(at, 13);
}

const OPEN_LABEL = { true: "Ouvert", false: "Fermé" } as const;

function numberedPin(n: number, state: boolean | null) {
  return L.divIcon({
    className: `pin-number ${state === null ? "unknown" : state ? "open" : "closed"}`,
    html: `<span>${n}</span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

/** Fiche d'un lieu. Construite en DOM : les textes viennent d'OpenStreetMap ou d'Overture, jamais injectés en HTML. */
function placePopup(n: number, place: NearbyPlace): HTMLElement {
  const el = document.createElement("div");
  el.className = "place-popup";
  const line = (className: string, text: string) => {
    const div = document.createElement("div");
    div.className = className;
    div.textContent = text;
    el.append(div);
    return div;
  };
  line("place-name", `${n}. ${place.name}`);
  const state = place.openNow === null ? "Horaires inconnus" : OPEN_LABEL[`${place.openNow}`];
  line(`place-state ${place.openNow === null ? "unknown" : place.openNow ? "open" : "closed"}`, `${state} · ${formatDistance(place.distanceMeters)}`);
  if (place.address) line("place-meta", place.address);
  if (place.openingHours) line("place-meta", place.openingHours);
  if (place.phone) {
    const a = document.createElement("a");
    a.href = `tel:${place.phone.replace(/[^+\d]/g, "")}`;
    a.textContent = place.phone;
    line("place-meta", "").append(a);
  }
  if (place.website && /^https?:\/\//.test(place.website)) {
    const a = document.createElement("a");
    a.href = place.website;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Site web";
    line("place-meta", "").append(a);
  }
  if (place.source === "overture") line("place-meta place-source", "Source : Overture Maps (sans horaires)");
  return el;
}

export function showPlaces(center: Place, label: string, openNow: boolean, places: NearbyPlace[]): void {
  clearMap();
  const bounds = L.latLngBounds([[center.lat, center.lon]]);
  if (center.name !== "Ma position")
    L.marker([center.lat, center.lon], { icon: pin("#1f3a5f") }).bindPopup(center.name).addTo(layer);
  places.forEach((place, i) => {
    L.marker([place.lat, place.lon], { icon: numberedPin(i + 1, place.openNow), zIndexOffset: 1000 - i })
      .bindPopup(placePopup(i + 1, place))
      .addTo(layer);
    bounds.extend([place.lat, place.lon]);
  });
  focus = bounds.pad(0.1);
  map.fitBounds(focus, FIT);

  info.innerHTML = "";
  const title = document.createElement("strong");
  title.textContent = `${places.length} ${label}${openNow ? " ouvert(e)s maintenant" : ""}`;
  const meta = document.createElement("span");
  meta.textContent = `Autour de ${center.name === "Ma position" ? "votre position" : shortName(center)} · la plus proche à ${formatDistance(places[0].distanceMeters)}`;
  info.append(title, meta);
  info.hidden = false;
}

/** À appeler quand le panneau devient visible, avant de cadrer la carte. */
export function resizeMap(): void {
  map.invalidateSize();
}

export function clearMap(): void {
  layer.clearLayers();
  focus = null;
  info.hidden = true;
}

export function showMarker(place: Place): void {
  L.marker([place.lat, place.lon], { icon: pin("#1f3a5f") })
    .bindPopup(place.name)
    .addTo(layer)
    .openPopup();
  focus = L.latLng(place.lat, place.lon).toBounds(800);
  map.fitBounds(focus);
}

export function showRoute(route: Route): void {
  clearMap();
  const line = L.polyline(route.geometry, { color: "#1f3a5f", weight: 4, opacity: 0.9, lineCap: "round", lineJoin: "round" }).addTo(layer);
  L.marker([route.from.lat, route.from.lon], { icon: pin("#3d6b55") }).bindPopup(`Départ : ${route.from.name}`).addTo(layer);
  L.marker([route.to.lat, route.to.lon], { icon: pin("#9f2d2d") }).bindPopup(`Arrivée : ${route.to.name}`).addTo(layer);
  for (const segment of route.departementales ?? [])
    L.polyline(segment, { color: DEPARTEMENTALE_COLOR, weight: 6, opacity: 0.95, lineCap: "round", lineJoin: "round" })
      .bindTooltip("Départementale", { sticky: true })
      .addTo(layer);
  focus = line.getBounds();
  map.fitBounds(focus, FIT);

  const km = (route.distanceMeters / 1000).toFixed(1).replace(".", ",");
  const minutes = Math.round(route.durationSeconds / 60);
  const duration = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}` : `${minutes} min`;
  info.innerHTML = "";
  const title = document.createElement("strong");
  title.textContent = `${shortName(route.from)} → ${shortName(route.to)}`;
  const meta = document.createElement("span");
  meta.textContent = [MODE_LABEL[route.mode], ...route.avoid.map((a) => AVOID_LABEL[a]), `${km} km`, duration].join(" · ");
  info.append(title, meta);
  if (route.departementales?.length) {
    const legend = document.createElement("span");
    legend.className = "route-legend";
    legend.style.setProperty("--swatch", DEPARTEMENTALE_COLOR);
    legend.textContent = "Portions sur des départementales";
    info.append(legend);
  }
  info.hidden = false;
}
