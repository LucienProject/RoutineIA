// Position de l'utilisateur (API Geolocation du navigateur), envoyée à l'agent avec chaque message.
import type { UserLocation } from "../shared/types";

let current: UserLocation | undefined;
const listeners: ((location: UserLocation) => void)[] = [];

/** Demande l'autorisation au navigateur puis suit les déplacements. Sans autorisation, la position reste inconnue. */
export function watchLocation(): void {
  if (!("geolocation" in navigator)) return;
  navigator.geolocation.watchPosition(
    ({ coords }) => {
      current = { lat: coords.latitude, lon: coords.longitude, accuracy: Math.round(coords.accuracy) };
      for (const listener of listeners) listener(current);
    },
    (err) => console.info(`Géolocalisation indisponible : ${err.message}`),
    { enableHighAccuracy: true, maximumAge: 60_000 },
  );
}

export function currentLocation(): UserLocation | undefined {
  return current;
}

export function onLocation(listener: (location: UserLocation) => void): void {
  listeners.push(listener);
  if (current) listener(current);
}
