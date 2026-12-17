# Routine IA

Agenda et carte OpenStreetMap pilotés par un agent IA (modèle Ollama), en texte ou à la voix.

```
┌──────────────┬────────────────┬──────────────┐
│   Agenda     │   Assistant    │    Carte     │
│ (FullCalendar)│ texte + micro │  (Leaflet/OSM)│
└──────────────┴────────────────┴──────────────┘
```

## Démarrer

```bash
npm install
cp .env.example .env  # puis renseigner LLM_API_KEY (la même clé que Jin)
npm run dev           # interface sur http://localhost:5173, API sur :3001
```

En production : `npm run build && npm start` (tout est servi sur le port 3001).

## Fonctionnement

1. L'utilisateur écrit ou parle (reconnaissance vocale du navigateur, `fr-FR`).
2. Le serveur envoie le message au modèle (Ollama, via l'API compatible OpenAI `/v1/chat/completions`, comme Jin) avec la liste des **outils** disponibles.
3. Le modèle choisit les outils à appeler, le serveur les exécute et lui renvoie les résultats, jusqu'à la réponse finale. Chaque appel d'outil est affiché dans le terminal du serveur.
4. Le serveur renvoie la réponse et des **actions d'interface** (rafraîchir l'agenda, tracer un itinéraire…). Au départ, seule la discussion est affichée : l'agenda ou la carte s'ouvrent à la première action qui les concerne, et se ferment avec leur bouton ×. La lecture vocale des réponses est désactivée par défaut (case « Lecture vocale »).

## Modèle

Configuré dans `.env` : `LLM_API_BASE` (par défaut l'API de Jin), `LLM_API_KEY`, `LLM_MODEL` (par défaut `mistral-small3.2:latest`). Le modèle peut aussi être changé dans l'interface ; le choix est mémorisé dans le navigateur. Avec un Ollama local : `LLM_API_BASE=http://localhost:11434`, sans clé.

Le modèle doit savoir **appeler des outils** (*function calling*). Tests effectués sur les deux exemples :

| Modèle | Résultat |
|---|---|
| `mistral-small3.2` | 6/6, 4 à 6 s |
| `gemma4:12b` | 4/4, 8 à 55 s |
| `qwen3.6:35b-a3b` | appelle bien les outils, mais plantage serveur (erreur CUDA) lors du test |
| `deepseek-r1:32b` | **inutilisable** : n'appelle pas les outils et invente les résultats |

## Actions de l'agent

| Domaine | Outil | Exemple de demande |
|---|---|---|
| Agenda | `list_events` | « Qu'est-ce que j'ai la semaine prochaine ? » |
| Agenda | `create_event` | « Crée un événement le 12 octobre prochain, titre "garde de 24h", jusqu'au 13 octobre » |
| Agenda | `update_event` | « Décale ma garde au 15 octobre » |
| Agenda | `delete_event` | « Supprime la garde de 24h » |
| Carte | `search_place` | « Montre-moi la tour Eiffel » |
| Carte | `create_route` | « Je veux aller à l'Opéra depuis la gare de Lyon, crée un itinéraire » |
| Carte | `create_route` (avec `avoid`) | « Va à Lyon sans péage ni autoroute » : évite autoroutes, péages, ferries, routes non goudronnées (pas les départementales ; à vélo, « hors départementales » passe par les voies calmes et colore en orange les départementales restantes) |
| Carte | `search_nearby` | « Trouve une boulangerie ouverte près de moi », « Pharmacies autour de la Bastille », puis « Emmène-moi à la plus proche » |
| Carte | `clear_map` | « Efface la carte » |

Pour ajouter une action : une entrée dans `TOOLS` ([server/tools.ts](server/tools.ts)) et, si elle doit modifier l'écran, un nouveau type dans `UiAction` ([shared/types.ts](shared/types.ts)) géré dans `applyActions` ([src/main.ts](src/main.ts)).

## Structure

```
server/
  index.ts    API HTTP (Express)
  agent.ts    boucle de l'agent, appel au modèle + consignes (prompt système)
  tools.ts    définitions et exécution des outils
  store.ts    événements stockés dans data/events.json
  geo.ts      géocodage Nominatim + itinéraires Valhalla
  poi.ts      lieux publics et commerces autour d'un point (Overpass, secours Photon) + « ouvert maintenant »
src/          interface (Vite) : agenda, carte, discussion, voix
shared/       types communs
```

## Limites actuelles

- **Transports en commun** non gérés (seuls voiture, marche et vélo sont calculés).
- **Services OSM publics** (Nominatim, Valhalla FOSSGIS, Overpass, Photon, tuiles) : adaptés à un prototype, pas à un usage intensif. Pour la production, héberger ou louer ces services.
- **Historique de discussion en mémoire** : perdu au redémarrage du serveur.
- **Reconnaissance vocale** : Chrome, Edge et Safari (pas Firefox).
- Agenda local, pas encore synchronisé avec Google Agenda ou un autre calendrier.
