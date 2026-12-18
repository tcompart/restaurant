# Restaurant Web

Das Frontend ist ein eigenständig auslieferbarer statischer Next.js-Export.
Das Grundgerüst zeigt bislang nur eine Platzhalterseite; eine Raumplan-API,
Authentifizierung und ein Editor sind noch nicht angebunden.

```sh
cd restaurant-web
npm ci
npm run dev
```

Die Entwicklungsseite ist unter `http://localhost:3001` erreichbar.
`npm run build` schreibt den statischen Export nach `out/`; `npm test` prüft
anschließend die exportierte Startseite. Der Inhalt kann auf einem statischen
Webhost betrieben werden. Alternativ lässt sich ein Container bauen:

```sh
docker build -t restaurant-web .
docker run --rm -p 8080:80 restaurant-web
```

Für den produktiven Zugriff auf das Backend müssen Authentifizierung und ein
geeigneter API-Zugang eingerichtet werden; das Backend ist derzeit privat.
