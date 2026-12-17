// La boucle de l'agent : le modèle choisit les outils, le serveur les exécute, jusqu'à la réponse finale.
// Le modèle est servi par Ollama derrière une API compatible OpenAI (/v1/chat/completions), comme dans Jin.
import { randomUUID } from "node:crypto";
import type { ChatResponse, NearbyPlace, UiAction, UserLocation } from "../shared/types.js";
import { TOOL_DEFINITIONS, runTool } from "./tools.js";

const API_BASE = process.env.LLM_API_BASE ?? "https://api.jin-robot.casa";
const API_PATH = process.env.LLM_API_PATH ?? "/v1/chat/completions";
const API_KEY = process.env.LLM_API_KEY ?? "";
export const DEFAULT_MODEL = process.env.LLM_MODEL || "mistral-small3.2:latest";
const MAX_STEPS = 10;

if (!API_KEY && !API_BASE.includes("localhost")) console.warn("⚠️  LLM_API_KEY non défini : l'API risque de répondre 401.");

// --- Format des messages (API compatible OpenAI) ---

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string | Record<string, unknown> };
}

type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface CompletionResponse {
  choices?: { message: { content?: string | null; tool_calls?: ToolCall[] }; finish_reason?: string }[];
  error?: { message?: string } | string;
}

export class LlmError extends Error {}

function authHeaders(): Record<string, string> {
  return API_KEY ? { authorization: `Bearer ${API_KEY}` } : {};
}

async function complete(model: string, messages: Message[]) {
  let res: Response;
  try {
    res = await fetch(API_BASE + API_PATH, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0.2, // réponses plus stables pour l'appel d'outils
        messages,
        tools: TOOL_DEFINITIONS.map((fn) => ({ type: "function", function: fn })),
      }),
    });
  } catch (err) {
    throw new LlmError(`Impossible de joindre le modèle (${API_BASE}) : ${(err as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) throw new LlmError("Clé d'API refusée : vérifie LLM_API_KEY.");
  const data = (await res.json().catch(() => ({}))) as CompletionResponse;
  const choice = data.choices?.[0];
  if (!res.ok || !choice) {
    const detail = typeof data.error === "string" ? data.error : data.error?.message;
    throw new LlmError(`Erreur du modèle (${res.status})${detail ? ` : ${detail}` : ""}`);
  }
  return choice.message;
}

/** Ollama renvoie les arguments en chaîne JSON (format OpenAI) ou déjà en objet selon les versions. */
function parseArguments(args: ToolCall["function"]["arguments"]): Record<string, unknown> | null {
  if (typeof args !== "string") return args ?? {};
  try {
    return args.trim() ? (JSON.parse(args) as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

/** Certains modèles « raisonnants » laissent leur réflexion dans le texte. */
function cleanReply(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

// --- Consignes ---

function systemPrompt(timeZone: string, location?: UserLocation): string {
  const now = new Date();
  const today = new Intl.DateTimeFormat("fr-FR", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);
  const isoToday = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now); // AAAA-MM-JJ

  return `Tu es l'assistant d'une application qui réunit un agenda et une carte OpenStreetMap. L'utilisateur te parle en texte ou à la voix ; ses messages vocaux sont transcrits automatiquement et peuvent contenir des erreurs de transcription ou de frappe (« garde de Lyon » pour « gare de Lyon », par exemple) : corrige-les avec bon sens.

Nous sommes le ${today} (${isoToday}), fuseau ${timeZone}. Résous les dates relatives à partir de là : « le 12 octobre prochain » désigne la prochaine occurrence à venir de cette date. Toutes les heures sont locales.

Tu agis UNIQUEMENT à travers les outils fournis. N'affirme jamais avoir créé, modifié, supprimé ou tracé quelque chose sans avoir appelé l'outil correspondant et reçu son résultat. Si un outil renvoie une erreur, dis-le.

Agenda :
- Sans heure précisée, crée un événement sur journée(s) entière(s) (all_day = true).
- Pour modifier ou supprimer, retrouve d'abord l'événement avec list_events. S'il y a plusieurs candidats, demande lequel.

Carte :
${
  location
    ? `- Position actuelle de l'utilisateur (géolocalisation du navigateur) : ${location.lat.toFixed(5)}, ${location.lon.toFixed(5)}. Quand il parle de « ici », « ma position », « où je suis », ou ne donne pas de point de départ pour un itinéraire, passe exactement « ma position » à l'outil.`
    : "- La position actuelle de l'utilisateur est inconnue (géolocalisation non autorisée). S'il demande un itinéraire depuis « ici » ou sans point de départ, demande-lui d'où il part : n'invente jamais de lieu."
}
- Pour trouver des commerces ou lieux publics autour (boulangerie, pharmacie, hôpital, restaurant…), utilise search_nearby, avec open_now = true si l'utilisateur veut que ce soit ouvert. Annonce le ou les plus proches (nom, distance, ouvert ou non) sans réciter toute la liste. Pour y aller ensuite (« emmène-moi à la plus proche », « la deuxième »), passe l'id du résultat (« lieu:1 ») à create_route, sans le chercher à nouveau.
- Pour un itinéraire, appelle directement create_route avec des lieux précis et leur ville (« Opéra » à Paris = « Opéra Garnier, Paris »), sans chercher les lieux avant ni demander de précision. Mode driving, sauf si l'utilisateur dit explicitement à pied ou à vélo. Les transports en commun ne sont pas pris en charge : dis-le si on te les demande et propose la marche ou la voiture.
- Un itinéraire peut éviter les autoroutes, les péages, les ferries et les routes non goudronnées (paramètre avoid), seulement si l'utilisateur le demande. Si l'utilisateur demande d'éviter les départementales ou les nationales, passe-les quand même dans avoid (departementale, nationale) : l'outil te dira quoi répondre. À vélo, ne propose jamais d'éviter autoroutes ou péages (les vélos n'y vont pas).

Agis directement quand la demande est claire, sans demander de confirmation. Réponds ensuite en une ou deux phrases courtes, en français, sans markdown : ta réponse peut être lue à voix haute. Annonce ce que tu as fait (date retenue, distance et durée d'un trajet, telle que duration_text la donne, et les voies évitées).`;
}

// --- Boucle ---

/** Historique par session de discussion (en mémoire : perdu au redémarrage du serveur). */
const sessions = new Map<string, Message[]>();
/** Derniers résultats de search_nearby par session, pour « emmène-moi à la plus proche ». */
const nearbyResults = new Map<string, Map<string, NearbyPlace>>();

export async function chat(
  sessionId: string,
  message: string,
  timeZone: string,
  model = DEFAULT_MODEL,
  location?: UserLocation,
): Promise<ChatResponse> {
  const history = sessions.get(sessionId) ?? [];
  const turn: Message[] = [...history, { role: "user", content: message }];
  const actions: UiAction[] = [];
  const nearby = nearbyResults.get(sessionId) ?? new Map<string, NearbyPlace>();
  nearbyResults.set(sessionId, nearby);

  for (let step = 0; step < MAX_STEPS; step++) {
    // Les consignes (avec la date du jour) sont recalculées à chaque appel, hors historique.
    const reply = await complete(model, [{ role: "system", content: systemPrompt(timeZone, location) }, ...turn]);
    const toolCalls = (reply.tool_calls ?? []).map((c) => ({ ...c, id: c.id || randomUUID() }));

    turn.push({ role: "assistant", content: reply.content ?? "", ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });

    if (toolCalls.length === 0) {
      sessions.set(sessionId, turn);
      return { reply: cleanReply(reply.content ?? "") || "C'est fait.", actions };
    }

    for (const call of toolCalls) {
      const args = parseArguments(call.function.arguments);
      const result =
        args === null
          ? { content: "Arguments JSON invalides, réessaie.", isError: true }
          : await runTool(call.function.name, args, { actions, location, timeZone, nearby });
      console.log(`[outil] ${call.function.name}(${JSON.stringify(args)}) → ${result.isError ? "ERREUR " : ""}${result.content.slice(0, 200)}`);
      turn.push({
        role: "tool",
        tool_call_id: call.id,
        content: result.isError ? `ERREUR : ${result.content}` : result.content,
      });
    }
  }

  // Trop d'étapes : on n'enregistre pas cet échange incomplet dans l'historique.
  return { reply: "Je n'ai pas réussi à terminer cette demande, peux-tu la reformuler ?", actions };
}

export function resetSession(sessionId: string): void {
  sessions.delete(sessionId);
  nearbyResults.delete(sessionId);
}

/** Modèles disponibles (hors modèles d'embedding), pour le sélecteur de l'interface. */
export async function listModels(): Promise<string[]> {
  const res = await fetch(API_BASE + "/v1/models", { headers: authHeaders() });
  if (!res.ok) return [];
  const data = (await res.json()) as { data?: { id: string }[] };
  return (data.data ?? []).map((m) => m.id).filter((id) => !/embed|bge-/i.test(id));
}
