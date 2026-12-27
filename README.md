# Restaurant-Plattform

Dieses Repository enthält zwei unabhängig baubare und auslieferbare Anwendungen:

| Verzeichnis | Anwendung |
| --- | --- |
| [`restaurant-app/`](restaurant-app/README.md) | Node.js-/Express-Backend mit PostgreSQL |
| [`restaurant-web/`](restaurant-web/README.md) | React-/Next.js-Frontend für den künftigen Raumplan |

Die Anwendungen haben eigene Abhängigkeiten, Lockfiles und CI-Pipelines. Das
Frontend wird statisch exportiert und verwendet die Authentifizierungs-API des Backends.
Fachliche Regeln und Daten bleiben im Backend. Die vollständige HTTP-API ist in
der [OpenAPI-Spezifikation](restaurant-app/openapi/openapi.yaml) dokumentiert;
der Ausblick und die nächsten Schritte stehen in der
[Feature-Roadmap](FEATURE-ROADMAP.md).

## Lokal starten

In zwei Terminals:

```sh
cd restaurant-app
npm run dev
```

```sh
cd restaurant-web
npm run dev
```

Das Backend läuft auf `http://localhost:8080`, das Frontend auf
`http://localhost:3000`. Der lokale Backend-Start verwendet flüchtigen
In-Memory-Speicher und benötigt keine Datenbank. Die Authentifizierungsendpunkte
benötigen lokale Schlüssel wie in der [Backend-Dokumentation](restaurant-app/README.md)
beschrieben.

Lokale Konfiguration wie `.env` wird nicht automatisch aus dem bisherigen
Repository-Root verschoben. Falls benötigt, muss sie lokal nach
`restaurant-app/.env` übernommen werden. Secrets gehören nicht ins Repository.
