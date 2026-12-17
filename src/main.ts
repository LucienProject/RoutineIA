import "./style.css";
import type { ChatResponse, UiAction } from "../shared/types";
import { initAgenda, refreshAgenda, resizeAgenda } from "./agenda";
import { clearMap, initMap, resizeMap, showMarker, showPlaces, showRoute, showUserLocation } from "./map";
import { currentLocation, onLocation, watchLocation } from "./location";
import { listen, speak, stopSpeaking, voiceInputSupported, type Listener } from "./voice";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const messagesEl = $<HTMLOListElement>("messages");
const form = $<HTMLFormElement>("composer");
const input = $<HTMLInputElement>("input");
const sendBtn = $<HTMLButtonElement>("send");
const micBtn = $<HTMLButtonElement>("mic");
const speakToggle = $<HTMLInputElement>("speak-toggle");
const suggestionsEl = $<HTMLDivElement>("suggestions");
const welcomeEl = $<HTMLDivElement>("welcome");
const conversationEl = $<HTMLDivElement>("conversation");
const PLACEHOLDER = input.placeholder;
const modelSel = $<HTMLSelectElement>("model");

initAgenda($("calendar"));
initMap($("map"), $("route-info"));
watchLocation();
onLocation(showUserLocation);

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
let sessionId = crypto.randomUUID();
let busy = false;

// --- Choix du modèle (mémorisé dans le navigateur) ---
async function loadModels(): Promise<void> {
  try {
    const { models, default: def } = (await (await fetch("/api/models")).json()) as { models: string[]; default: string };
    const saved = localStorage.getItem("routine-model");
    const pick = [saved, def].find((m) => m && models.includes(m)) ?? models[0];
    modelSel.replaceChildren(
      ...models.map((m) => {
        const opt = document.createElement("option");
        opt.value = opt.textContent = m;
        opt.selected = m === pick;
        return opt;
      }),
    );
    if (!models.length) throw new Error();
  } catch {
    modelSel.innerHTML = "<option value=''>(modèle par défaut)</option>";
  }
}
modelSel.addEventListener("change", () => localStorage.setItem("routine-model", modelSel.value));
void loadModels();

const SUGGESTIONS = [
  "Crée un événement le 12 octobre prochain, avec le titre « garde de 24h » qui dure jusqu'au 13 octobre",
  "Je veux aller à l'Opéra Paris depuis la gare de Lyon, crée un itinéraire",
  "Qu'est-ce que j'ai de prévu ce mois-ci ?",
];

function addMessage(role: "user" | "agent" | "error", text: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = `msg ${role}`;
  li.textContent = text;
  welcomeEl.hidden = true;
  messagesEl.append(li);
  conversationEl.scrollTo({ top: conversationEl.scrollHeight, behavior: "smooth" });
  return li;
}

// --- Panneaux latéraux : fermés au départ, ouverts quand l'agent agit dessus ---
type PanelName = "agenda" | "map";
const panels: Record<PanelName, HTMLElement> = { agenda: $("agenda-panel"), map: $("map-panel") };

function openPanel(name: PanelName): void {
  const panel = panels[name];
  if (!panel.hidden) return;
  panel.hidden = false;
  // Le panneau était masqué : la bibliothèque doit recalculer sa taille avant d'afficher quoi que ce soit.
  if (name === "agenda") resizeAgenda();
  else resizeMap();
}

function closePanel(name: PanelName): void {
  panels[name].hidden = true;
}

for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-close]")) {
  btn.addEventListener("click", () => closePanel(btn.dataset.close as PanelName));
}

function applyActions(actions: UiAction[]): void {
  for (const action of actions) {
    if (action.type.startsWith("calendar.")) openPanel("agenda");
    else if (action.type !== "map.clear") openPanel("map");

    switch (action.type) {
      case "calendar.refresh":
      case "calendar.show":
        refreshAgenda(action.focusDate);
        break;
      case "map.route":
        showRoute(action.route);
        break;
      case "map.marker":
        showMarker(action.place);
        break;
      case "map.places":
        showPlaces(action.center, action.label, action.openNow, action.places);
        break;
      case "map.clear":
        clearMap();
        break;
    }
  }
}

function setBusy(value: boolean): void {
  busy = value;
  sendBtn.disabled = value;
  input.disabled = value;
}

async function send(text: string): Promise<void> {
  const message = text.trim();
  if (!message || busy) return;
  stopSpeaking();
  addMessage("user", message);
  input.value = "";
  setBusy(true);
  const pending = addMessage("agent", "");
  pending.classList.add("pending");
  pending.setAttribute("aria-label", "L'assistant réfléchit");
  pending.append(...Array.from({ length: 3 }, () => document.createElement("span")));

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, message, timeZone, model: modelSel.value, location: currentLocation() }),
    });
    const data = (await res.json()) as ChatResponse & { error?: string };
    pending.remove();
    if (!res.ok) throw new Error(data.error ?? `Erreur ${res.status}`);
    applyActions(data.actions);
    addMessage("agent", data.reply);
    if (speakToggle.checked) speak(data.reply);
  } catch (err) {
    pending.remove();
    addMessage("error", err instanceof Error ? err.message : String(err));
  } finally {
    setBusy(false);
    input.focus();
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void send(input.value);
});

for (const text of SUGGESTIONS) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip";
  chip.textContent = text;
  chip.addEventListener("click", () => void send(text));
  suggestionsEl.append(chip);
}

$("reset").addEventListener("click", async () => {
  await fetch("/api/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId }),
  });
  sessionId = crypto.randomUUID();
  messagesEl.innerHTML = "";
  welcomeEl.hidden = false;
  closePanel("agenda");
  closePanel("map");
  clearMap();
  stopSpeaking();
});

// --- Micro : un clic pour parler, l'envoi part automatiquement à la fin de la phrase ---
let listener: Listener | null = null;

if (!voiceInputSupported) {
  micBtn.disabled = true;
  micBtn.title = "Reconnaissance vocale non disponible dans ce navigateur (essaie Chrome, Edge ou Safari)";
}

micBtn.addEventListener("click", () => {
  if (listener) {
    listener.stop();
    return;
  }
  if (busy) return;
  stopSpeaking();
  micBtn.classList.add("listening");
  input.placeholder = "Je t'écoute…";
  listener = listen({
    onInterim: (text) => (input.value = text),
    onFinal: (text) => {
      listener = null;
      micBtn.classList.remove("listening");
      input.placeholder = PLACEHOLDER;
      if (text) void send(text);
    },
    onError: (message) => addMessage("error", message),
  });
});
