// Entrée et sortie vocales avec les API du navigateur (Web Speech API).
// Reconnaissance : Chrome, Edge, Safari. Synthèse : tous les navigateurs récents.

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

type RecognitionCtor = new () => SpeechRecognitionLike;

const Recognition: RecognitionCtor | undefined =
  (window as unknown as { SpeechRecognition?: RecognitionCtor }).SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition;

export const voiceInputSupported = Boolean(Recognition);

export interface Listener {
  stop(): void;
}

/**
 * Écoute le micro. `onInterim` reçoit la transcription en cours,
 * `onFinal` la phrase complète (ou une chaîne vide si rien n'a été compris).
 */
export function listen(handlers: {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
}): Listener | null {
  if (!Recognition) return null;
  const rec = new Recognition();
  rec.lang = "fr-FR";
  rec.interimResults = true;
  rec.continuous = false;
  let transcript = "";

  rec.onresult = (e) => {
    transcript = Array.from(e.results)
      .map((r) => r[0].transcript)
      .join("");
    handlers.onInterim(transcript);
  };
  rec.onerror = (e) => {
    if (e.error === "not-allowed") handlers.onError("Accès au micro refusé.");
    else if (e.error !== "no-speech" && e.error !== "aborted") handlers.onError(`Micro : ${e.error}`);
  };
  rec.onend = () => handlers.onFinal(transcript.trim());
  rec.start();
  return { stop: () => rec.stop() };
}

// --- Synthèse vocale en français ---

/** Les navigateurs chargent leurs voix en différé : la liste peut être vide au premier appel. */
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const voices = speechSynthesis.getVoices();
  if (voices.length) return Promise.resolve(voices);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500); // certains navigateurs n'émettent jamais l'événement
  });
}

// Voix naturelles connues (macOS, Chrome, Windows), par ordre de préférence.
const PREFERRED = ["thomas", "amélie", "audrey", "aurélie", "marie", "google français", "denise", "julie", "hortense"];
// Voix « fantaisie » de macOS, à éviter.
const NOVELTY = /grandma|grandpa|rocko|eddy|flo|sandy|shelley|jacques|reed/i;

/** Choisit une voix française naturelle : France d'abord, voix connues et « améliorées » en priorité. */
function pickFrenchVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | undefined {
  const lang = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-");
  const known = (v: SpeechSynthesisVoice) => {
    const i = PREFERRED.findIndex((name) => v.name.toLowerCase().includes(name));
    return i === -1 ? 0 : 5 - i * 0.1;
  };
  const score = (v: SpeechSynthesisVoice) =>
    (lang(v) === "fr-fr" ? 10 : 0) +
    known(v) +
    (/premium|enhanced|améliorée|natural/i.test(v.name) ? 2 : 0) -
    (NOVELTY.test(v.name) ? 20 : 0);
  return voices
    .filter((v) => lang(v).startsWith("fr"))
    .sort((a, b) => score(b) - score(a))[0];
}

let frenchVoice: Promise<SpeechSynthesisVoice | undefined> | undefined;

export function speak(text: string): void {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  frenchVoice ??= loadVoices().then(pickFrenchVoice);
  void frenchVoice.then((voice) => {
    if (!voice) console.warn("Aucune voix française installée : lecture avec la voix par défaut.");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voice?.lang ?? "fr-FR";
    if (voice) utterance.voice = voice;
    speechSynthesis.speak(utterance);
  });
}

export function stopSpeaking(): void {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}
