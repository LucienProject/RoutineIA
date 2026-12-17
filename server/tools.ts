// Les actions que l'agent peut effectuer sur l'agenda et la carte.
// Chaque outil = une définition (envoyée à Claude) + une fonction qui l'exécute.
import type { CalendarEvent, TravelMode, UiAction, UserLocation } from "../shared/types.js";
import * as store from "./store.js";
import { computeRoute, geocode, isSelfReference, searchPlaces } from "./geo.js";

export interface ToolContext {
  /** Actions à renvoyer à l'interface (rafraîchir l'agenda, tracer un itinéraire…). */
  actions: UiAction[];
  /** Position de l'utilisateur, si le navigateur l'a fournie. */
  location?: UserLocation;
}

/** Définition d'outil au format « function calling » (OpenAI / Ollama). */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

interface ToolSpec {
  definition: ToolDefinition;
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

// --- Dates : l'agent manipule des fins de journée INCLUSES, le stockage des fins EXCLUSIVES ---

function addDays(date: string, days: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Vue d'un événement telle que présentée à l'agent (fin incluse pour les journées entières). */
function forAgent(e: CalendarEvent) {
  return { ...e, end: e.allDay ? addDays(e.end, -1) : e.end };
}

function normalize(start: string, end: string | null, allDay: boolean) {
  if (allDay) {
    const s = start.slice(0, 10);
    const lastDay = (end ?? start).slice(0, 10);
    return { start: s, end: addDays(lastDay, 1) };
  }
  // Sans fin précisée, un événement horaire dure 1 h.
  const fallbackEnd = new Date(new Date(start).getTime() + 3600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const localIso = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
  return { start, end: end ?? localIso(fallbackEnd) };
}

const optionalString = { type: "string" } as const;

const MODES: TravelMode[] = ["driving", "walking", "cycling"];

export const TOOLS: ToolSpec[] = [
  // ------------------------------- AGENDA -------------------------------
  {
    definition: {
      name: "list_events",
      description:
        "Liste les événements de l'agenda qui chevauchent une période. Utilise-le avant de modifier ou supprimer un événement pour trouver son id, ou pour répondre à une question sur le planning.",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string", description: "Début de la période, date ISO (AAAA-MM-JJ)." },
          to: {
            type: "string",
            description: "DERNIER jour de la période, inclus, date ISO (AAAA-MM-JJ). Pour tout le mois de décembre : from=…-12-01, to=…-12-31. Pour une seule journée : from = to.",
          },
        },
        required: ["from", "to"],
      },
    },
    run: async (input, ctx) => {
      const from = (input.from as string).slice(0, 10);
      const lastDay = (input.to as string).slice(0, 10);
      ctx.actions.push({ type: "calendar.show", focusDate: from });
      // Le stockage compare avec une borne de fin exclue : on prend le lendemain du dernier jour.
      return (await store.listEvents(from, addDays(lastDay, 1))).map(forAgent);
    },
  },
  {
    definition: {
      name: "create_event",
      description:
        "Crée un événement dans l'agenda. Pour un événement sur une ou plusieurs journées entières, all_day=true, start et end sont des dates AAAA-MM-JJ et end est le DERNIER jour inclus (un événement du 12 au 13 octobre : start=…-10-12, end=…-10-13). Pour un événement horaire, all_day=false et start/end sont des dates-heures locales AAAA-MM-JJTHH:MM:SS.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          start: { type: "string" },
          end: { ...optionalString, description: "Fin (dernier jour inclus si all_day). Absente : même jour, ou 1 h pour un événement horaire." },
          all_day: { type: "boolean" },
          location: { ...optionalString, description: "Adresse ou lieu, si mentionné." },
          description: optionalString,
        },
        required: ["title", "start", "all_day"],
      },
    },
    run: async (input, ctx) => {
      const allDay = (input.all_day as boolean | undefined) ?? !String(input.start).includes("T");
      const { start, end } = normalize(input.start as string, (input.end as string | undefined) || null, allDay);
      const event = await store.createEvent({
        title: input.title as string,
        start,
        end,
        allDay,
        location: (input.location as string | undefined) || undefined,
        description: (input.description as string | undefined) || undefined,
      });
      ctx.actions.push({ type: "calendar.refresh", focusDate: event.start });
      return { created: forAgent(event) };
    },
  },
  {
    definition: {
      name: "update_event",
      description:
        "Modifie un événement existant (id obtenu via list_events). Les champs omis restent inchangés. Mêmes conventions de dates que create_event ; si tu changes les dates, donne start, end et all_day.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          title: optionalString,
          start: optionalString,
          end: optionalString,
          all_day: { type: "boolean" },
          location: optionalString,
          description: optionalString,
        },
        required: ["id"],
      },
    },
    run: async (input, ctx) => {
      const patch: Partial<CalendarEvent> = {
        title: (input.title as string | undefined) || undefined,
        location: (input.location as string | undefined) || undefined,
        description: (input.description as string | undefined) || undefined,
      };
      if (input.start) {
        const allDay = (input.all_day as boolean | undefined) ?? !String(input.start).includes("T");
        Object.assign(patch, { allDay }, normalize(input.start as string, (input.end as string | undefined) || null, allDay));
      }
      const event = await store.updateEvent(input.id as string, patch);
      if (!event) throw new Error(`Aucun événement avec l'id ${input.id}`);
      ctx.actions.push({ type: "calendar.refresh", focusDate: event.start });
      return { updated: forAgent(event) };
    },
  },
  {
    definition: {
      name: "delete_event",
      description: "Supprime un événement de l'agenda (id obtenu via list_events).",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
    run: async (input, ctx) => {
      if (!(await store.deleteEvent(input.id as string))) throw new Error(`Aucun événement avec l'id ${input.id}`);
      ctx.actions.push({ type: "calendar.refresh" });
      return { deleted: input.id };
    },
  },

  // -------------------------------- CARTE --------------------------------
  {
    definition: {
      name: "search_place",
      description:
        "Affiche UN lieu sur la carte avec un marqueur (« montre-moi… », « où est… »). Ne l'utilise PAS pour préparer un itinéraire : create_route trouve lui-même les lieux.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Nom et ville, ex. « Opéra Garnier, Paris ». « ma position » pour montrer où se trouve l'utilisateur.",
          },
        },
        required: ["query"],
      },
    },
    run: async (input, ctx) => {
      const query = input.query as string;
      const places = isSelfReference(query) ? [await geocode(query, ctx.location)] : await searchPlaces(query, 3, ctx.location);
      if (places.length === 0) throw new Error(`Lieu introuvable : « ${input.query} »`);
      ctx.actions.push({ type: "map.marker", place: places[0] });
      return places;
    },
  },
  {
    definition: {
      name: "create_route",
      description:
        "Calcule un itinéraire entre deux lieux et le trace sur la carte. Appelle-le directement avec les noms des lieux, il les géolocalise lui-même. Donne des noms précis avec la ville, ex. « Gare de Lyon, Paris », « Opéra Garnier, Paris ». Pour la position actuelle de l'utilisateur, passe exactement « ma position ».",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string" },
          to: { type: "string" },
          mode: {
            type: "string",
            enum: MODES,
            description: "driving (voiture) par défaut. walking uniquement si l'utilisateur dit « à pied » ou « en marchant », cycling uniquement s'il dit « à vélo ».",
          },
        },
        required: ["from", "to"],
      },
    },
    run: async (input, ctx) => {
      const [from, to] = await Promise.all([
        geocode(input.from as string, ctx.location),
        geocode(input.to as string, ctx.location),
      ]);
      const route = await computeRoute(from, to, MODES.includes(input.mode as TravelMode) ? (input.mode as TravelMode) : "driving");
      ctx.actions.push({ type: "map.route", route });
      return {
        from: from.name,
        to: to.name,
        mode: route.mode,
        distance_km: Math.round(route.distanceMeters / 100) / 10,
        duration_min: Math.round(route.durationSeconds / 60),
      };
    },
  },
  {
    definition: {
      name: "clear_map",
      description: "Efface les marqueurs et itinéraires affichés sur la carte.",
      parameters: { type: "object", properties: {} },
    },
    run: async (_input, ctx) => {
      ctx.actions.push({ type: "map.clear" });
      return { cleared: true };
    },
  },
];

export const TOOL_DEFINITIONS = TOOLS.map((t) => t.definition);

export async function runTool(
  name: string,
  input: unknown,
  ctx: ToolContext,
): Promise<{ content: string; isError: boolean }> {
  const tool = TOOLS.find((t) => t.definition.name === name);
  if (!tool) return { content: `Outil inconnu : ${name}`, isError: true };
  try {
    const result = await tool.run((input ?? {}) as Record<string, unknown>, ctx);
    return { content: JSON.stringify(result), isError: false };
  } catch (err) {
    return { content: err instanceof Error ? err.message : String(err), isError: true };
  }
}
