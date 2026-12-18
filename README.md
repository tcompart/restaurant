# Restaurant-Plattform

Dieses Repository enthält zwei unabhängig baubare und auslieferbare Anwendungen:

| Verzeichnis | Anwendung |
| --- | --- |
| [`restaurant-app/`](restaurant-app/README.md) | Node.js-/Express-Backend mit PostgreSQL |
| [`restaurant-web/`](restaurant-web/README.md) | React-/Next.js-Frontend für den künftigen Raumplan |

Die Anwendungen haben eigene Abhängigkeiten, Lockfiles und CI-Pipelines. Das
Frontend wird statisch exportiert und enthält noch keine Verbindung zum Backend.
Fachliche Regeln und Daten bleiben im Backend. Der Ausblick und die nächsten
Schritte stehen in der [Feature-Roadmap](FEATURE-ROADMAP.md).

Lokale Konfiguration wie `.env` wird nicht automatisch aus dem bisherigen
Repository-Root verschoben. Falls benötigt, muss sie lokal nach
`restaurant-app/.env` übernommen werden. Secrets gehören nicht ins Repository.
