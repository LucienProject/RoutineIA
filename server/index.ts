// Serveur HTTP : API de l'agent + lecture de l'agenda. En production, sert aussi l'interface compilée.
import express from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { DEFAULT_MODEL, LlmError, chat, listModels, resetSession } from "./agent.js";
import { listEvents } from "./store.js";
import type { UserLocation } from "../shared/types.js";

/** Position envoyée par le navigateur, ignorée si elle n'est pas valide. */
function parseLocation(value: unknown): UserLocation | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { lat, lon, accuracy } = value as Record<string, unknown>;
  if (typeof lat !== "number" || typeof lon !== "number") return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
  return { lat, lon, ...(typeof accuracy === "number" ? { accuracy } : {}) };
}

const app = express();
app.use(express.json());

app.get("/api/events", async (req, res) => {
  res.json(await listEvents(req.query.from as string | undefined, req.query.to as string | undefined));
});

app.get("/api/models", async (_req, res) => {
  try {
    res.json({ models: await listModels(), default: DEFAULT_MODEL });
  } catch {
    res.json({ models: [], default: DEFAULT_MODEL });
  }
});

app.post("/api/chat", async (req, res) => {
  const { sessionId, message, timeZone, model, location } = req.body ?? {};
  if (typeof sessionId !== "string" || typeof message !== "string" || !message.trim()) {
    res.status(400).json({ error: "sessionId et message sont requis" });
    return;
  }
  try {
    res.json(
      await chat(
        sessionId,
        message.trim(),
        typeof timeZone === "string" ? timeZone : "Europe/Paris",
        typeof model === "string" && model ? model : undefined,
        parseLocation(location),
      ),
    );
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err instanceof LlmError ? err.message : "Erreur inattendue côté serveur." });
  }
});

app.post("/api/reset", (req, res) => {
  if (typeof req.body?.sessionId === "string") resetSession(req.body.sessionId);
  res.json({ ok: true });
});

const dist = path.resolve("dist");
if (existsSync(dist)) app.use(express.static(dist));

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => console.log(`Serveur prêt sur http://localhost:${port}`));
