# Restaurant Web

Das Frontend ist ein eigenständig auslieferbarer statischer Next.js-Export.
Die Startseite zeigt bislang einen Platzhalter für den Raumplan. Die
Registrierung unter `/registrierung/` nimmt Name und E-Mail entgegen. Das lokale
Backend sendet einen Bestätigungslink und einen kopierbaren Code standardmäßig
an das lokale Mailpit-Postfach. Auf `/verifizierung/` wird die Registrierung mit Code,
Telefonnummer und Passwort abgeschlossen. Der Link übergibt den Code im
URL-Fragment `#token=...`; nach dem Einlesen wird er aus der Adresszeile
entfernt. Die Anmeldung erfolgt unter `/anmeldung/`. Wer das Passwort vergessen
hat, fordert unter `/passwort-vergessen/` einen Link an, der eine Stunde gültig
ist, und legt damit auf `/passwort-zuruecksetzen/` ein neues Passwort fest. Die
Seite antwortet für unbekannte Adressen genauso, damit nicht erkennbar ist, ob
ein Konto besteht.

Der Anmeldungstoken wird im `sessionStorage` der Browser-Registerkarte
gespeichert und beim Besuch der Startseite vom Backend geprüft. Er ist für
JavaScript auf derselben Origin zugänglich; XSS-Schutz ist deshalb wichtig.
Abmelden entfernt den lokalen Token, widerruft ihn aber nicht serverseitig.

```sh
cd restaurant-web
npm ci
npm run dev
```

Die Entwicklungsseite ist unter `http://localhost:3000` erreichbar. Das Backend
kann parallel mit `npm run dev` in `restaurant-app/` auf
`http://localhost:8080` gestartet werden. Für die Authentifizierung benötigt das
Backend die in dessen README beschriebenen lokalen Schlüssel und einen laufenden
Mailpit-Container. Das Postfach ist unter http://localhost:8025 erreichbar.
Lokal erlaubt das Backend Browseranfragen von
`http://localhost:3000`. Die lokale Verifizierung funktioniert nur, solange
derselbe Backend-Prozess läuft, da er Benutzer und Token im Speicher hält.

Für den statischen Produktions-Build muss `/auth` über einen Reverse Proxy auf
das Backend zeigen, oder `NEXT_PUBLIC_API_BASE_URL` beim Build auf eine
HTTPS-Backend-URL gesetzt werden. Im letzteren Fall muss das Backend oder der
Proxy CORS für die Frontend-Origin erlauben. Die öffentliche URL wird beim Build
eingebettet. Für das geplante Deployment ist
`NEXT_PUBLIC_API_BASE_URL=https://api.nicoco.de` beim Build zu setzen; das
Backend erlaubt in `PROD` die Origin `https://app.nicoco.de`.
Die Registrierung nutzt in `PROD` MailerSend; ein erneuter Versand bei
fehlgeschlagener Zustellung oder abgelaufenem Link ist noch nicht implementiert.
`npm run build` schreibt den statischen Export nach `out/`; `npm test` prüft
anschließend die exportierten Seiten und den Authentifizierungsclient. Der
optionale Integrationstest legt einen Benutzer im laufenden Backend an und
sollte nur gegen ein isoliertes Test-Backend und mit einer eigenen,
geeigneten Testadresse ausgeführt werden. Er löst über den konfigurierten
Anbieter einen Versand aus; bei MailerSend ist das eine echte E-Mail:

```sh
RESTAURANT_AUTH_INTEGRATION_API=http://localhost:8080 RESTAURANT_AUTH_INTEGRATION_EMAIL=<test-email> node --test tests/auth.integration.test.mjs
```

Der Inhalt des Exports kann auf einem statischen
Webhost betrieben werden. Alternativ lässt sich ein Container bauen:

```sh
docker build -t restaurant-web .
docker run --rm -p 8081:80 restaurant-web
```

Für produktiven Zugriff müssen ein geeigneter API-Zugang und der
Bestätigungs-E-Mail-Versand eingerichtet werden.

## Deployment zu Alfahosting

Der Workflow **Restaurant Web - Build and Deploy** baut und testet das Frontend
bei Push und Pull Request. Ein Upload erfolgt ausschließlich nach manuellem
Start über **Actions → Restaurant Web - Build and Deploy → Run workflow** mit
Branch `main`. Dabei wird `NEXT_PUBLIC_API_BASE_URL=https://api.nicoco.de` in
den Build eingebettet und der Inhalt von `out/` über explizites FTPS auf Port
21 nach `/app.nicoco.de` synchronisiert. SFTP über SSH wird nicht verwendet.

In den GitHub-Repository-Secrets müssen `FTPS_HOST` (Servername passend zum
TLS-Zertifikat, ohne Protokoll und Port), `FTPS_USER` und `FTPS_PASSWORD`
eingerichtet werden. Das Serverzertifikat wird geprüft; Zugangsdaten gehören
nicht ins Repository. Der Benutzername darf Buchstaben, Ziffern sowie `.`, `_`,
`@` und `-` enthalten.

**Achtung:** Das Zielverzeichnis ist ausschließlich für diesen Export
vorgesehen. Beim Deployment werden dort Dateien und Unterverzeichnisse gelöscht,
die im Export nicht vorhanden sind; das kann auch versteckte Dateien betreffen.
Der Upload ist
nicht atomar; währenddessen können vorübergehend unterschiedliche Versionen
sichtbar sein. Zertifikatsprüfung, Serverzugang, Schreibrechte und Zielpfad
müssen beim ersten echten Deployment geprüft werden.
