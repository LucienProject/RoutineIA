// Stockage des événements de l'agenda dans un fichier JSON local.
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { CalendarEvent } from "../shared/types.js";

const FILE = path.resolve("data/events.json");

async function load(): Promise<CalendarEvent[]> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as CalendarEvent[];
  } catch {
    return [];
  }
}

async function save(events: CalendarEvent[]): Promise<void> {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(events, null, 2));
}

export async function listEvents(from?: string, to?: string): Promise<CalendarEvent[]> {
  const events = await load();
  return events
    .filter((e) => (!to || e.start < to) && (!from || e.end > from))
    .sort((a, b) => a.start.localeCompare(b.start));
}

export async function createEvent(data: Omit<CalendarEvent, "id">): Promise<CalendarEvent> {
  const events = await load();
  const event: CalendarEvent = { id: randomUUID().slice(0, 8), ...data };
  events.push(event);
  await save(events);
  return event;
}

export async function updateEvent(
  id: string,
  patch: Partial<Omit<CalendarEvent, "id">>,
): Promise<CalendarEvent | null> {
  const events = await load();
  const event = events.find((e) => e.id === id);
  if (!event) return null;
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined && value !== null) (event as unknown as Record<string, unknown>)[key] = value;
  }
  await save(events);
  return event;
}

export async function deleteEvent(id: string): Promise<boolean> {
  const events = await load();
  const next = events.filter((e) => e.id !== id);
  if (next.length === events.length) return false;
  await save(next);
  return true;
}
