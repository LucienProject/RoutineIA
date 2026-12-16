// Panneau carte (Leaflet + tuiles OpenStreetMap).
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Place, Route } from "../shared/types";

let map: L.Map;
let layer: L.LayerGroup;
/** Cadre de ce qui est affiché, pour recadrer quand le panneau change de taille. */
let focus: L.LatLngBounds | null = null;
let info: HTMLElement;

// Marge basse plus grande : la fiche de l'itinéraire recouvre le bas de la carte.
const FIT: L.FitBoundsOptions = { paddingTopLeft: [40, 40], paddingBottomRight: [40, 120] };

const MODE_LABEL = { driving: "En voiture", walking: "À pied", cycling: "À vélo" } as const;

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
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">contributeurs OpenStreetMap</a>',
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  // La largeur du panneau change quand l'agenda s'ouvre ou se ferme à côté.
  new ResizeObserver(() => {
    map.invalidateSize();
    if (focus) map.fitBounds(focus, FIT);
  }).observe(el);
}

function shortName(place: Place): string {
  return place.name.split(",").slice(0, 2).join(",");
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
  focus = line.getBounds();
  map.fitBounds(focus, FIT);

  const km = (route.distanceMeters / 1000).toFixed(1).replace(".", ",");
  const minutes = Math.round(route.durationSeconds / 60);
  const duration = minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}` : `${minutes} min`;
  info.innerHTML = "";
  const title = document.createElement("strong");
  title.textContent = `${shortName(route.from)} → ${shortName(route.to)}`;
  const meta = document.createElement("span");
  meta.textContent = `${MODE_LABEL[route.mode]} · ${km} km · ${duration}`;
  info.append(title, meta);
  info.hidden = false;
}
