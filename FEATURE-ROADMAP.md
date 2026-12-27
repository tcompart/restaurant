# Entwicklungsplan & Feature-Roadmap: Restaurant-Plattform

Dieses Dokument dient dem Entwicklerteam als fundierte Roadmap und technische Spezifikation für die nächsten Ausbaustufen. Der Plan ist in drei aufeinander aufbauende Phasen unterteilt. Jede Phase enthält User Stories, Architektur- und Datenmodell-Hinweise, Algorithmen zur Kapazitätsoptimierung sowie konkrete Abnahmekriterien (Definition of Done).

## Übersicht der Phasen

| Phase | Fokusbereich | Kernwert | Priorität |
|---|---|---|---|
| Phase 1 | Reservierungs- & Belegungsmanagement | Verlässliche Platzvergabe, No-Show-Reduktion, Tisch-Kombinatorik & Kapazitätskontrolle | Höchste (Start) |
| Phase 2 | Menü- & Speisekarten-Optimierung | Kundenspezifische Personalisierung, Nährwerte, Transparenz | Mittel |
| Phase 3 | Bestellung & Bezahlung (Self-Service) | Effizienzsteigerung im Service, digitale Checkout-Prozesse | Ausbau |

## Phase 1: Reservierungs- & Belegungsmanagement

### 1.1 Zielsetzung & Scope

Ziel dieser Phase ist es, den Tischreservierungs- und Platzierungsprozess vollständig zu digitalisieren. Gäste können Tische online reservieren, während das Personal über eine Raumplan- und Auslastungsübersicht verfügt. Ein intelligenter Allokations-Algorithmus sorgt dafür, dass die Sitzplatzkapazität optimal ausgenutzt wird (Vermeidung von „Empty Seats“).

### 1.2 Tisch-Modellierung & Kapazitätsoptimierung (Architektur-Entscheidung)

#### 1.2.1 Reservierungslogik stabilisieren.

- Bei der Auswertung möglicher Tische dürfen nur **aktive Tische** berücksichtigt werden (`is_active = true`).
- Der Tischstatus (`setupStatus`) muss in der Verfügbarkeitsprüfung berücksichtigt werden.
- `BROKEN` und `MISSING` sind nicht buchbar.
- `STORED` gilt als verfügbar, kann aber operative Vorbereitung auslösen (Aufbau vor Termin).
- Ziel ist, dass diese Regeln sowohl in der Buchungsentscheidung als auch in der Verfügbarkeitsabfrage konsistent gelten.

#### 1.2.2 Operative Vorbereitung unterstützen.

- Hinweis-/Task-Mechanismus für Personal bei `STORED` (z. B. „Tisch bis Reservierungszeit aufstellen“).
- Späterer Ausbau zu TaskBoard/Notizen für Schichtübergaben und Team-Kommunikation.

#### 1.2.3 Tischkombinationen (`TableCombination`) inkl. Vorbereitungsaufgaben beim Zusammenstellen mehrerer Tische.

**Erreicht:**

- Größere Gruppen können über mehrere Tische platziert werden; die Zuordnung wird je Reservierung dauerhaft gespeichert. Eine Reservierung mit mehreren Tischen bildet damit die Kombination für ihren Zeitraum.
- Bei einer Reservierung mit mehreren Tischen entsteht automatisch eine Aufgabe zum Zusammenstellen (`PREPARE_COMBINATION`) für alle beteiligten Tische.
- Die Aufgabe kann erst erledigt werden, wenn alle beteiligten Tische aufgebaut (`SET_UP`) und nicht mehr durch eine andere Reservierung belegt sind. Andernfalls wird das Erledigen mit einem verständlichen Hinweis abgelehnt; die Hinweise sind auch in der Aufgabenliste sichtbar.
- Der physische Aufbau wird je Tisch in der Tisch-Historie festgehalten (siehe 1.2.4). Die Kombination wird bewusst nicht als eigenes Ereignis gespeichert, weil sie sich vollständig aus der Reservierung ergibt.

**Kommt mit dem Raumplan (siehe 1.3 A):**

- Derzeit ist nicht bekannt, wo die Tische im Gastraum stehen. Deshalb können momentan beliebige freie Tische kombiniert werden, auch wenn sie nicht nebeneinanderstehen.
- Erst mit dem Raumplan erhalten Tische eine Position (und Zone). Darauf aufbauend wird festgelegt, welche Tische benachbart und kombinierbar sind.
- Die Allokation berücksichtigt dann nur noch bestätigte, gültige Kombinationen aus zusammenhängenden Tischen (z. B. Tisch 3 + 4 + 5) und bevorzugt die kleinste passende Kombination.
- Bestätigte Kombinationsmöglichkeiten gehören zum Layout. Sie beschreiben, welche Tische kombiniert werden dürfen; sie sind nicht mit dem tatsächlichen Zusammenstellen für eine konkrete Reservierung gleichzusetzen.

#### 1.2.4 Tisch-Historie als Event-Stream

Jede Änderung an einem Tisch wird als Ereignis mit Begründung festgehalten. Daraus ergibt sich jederzeit der aktuelle Zustand eines Tisches und nachvollziehbar, wer wann was warum geändert hat.

**Ereignisse:** Tisch angelegt, umbenannt, aktiviert/deaktiviert, Aufbaustatus geändert, zwischen Standard- und Gemeinschaftstisch gewechselt. Eine Begründung ist bei jeder Änderung Pflicht.

**Erreicht:**

- Die Historie ist die einzige Quelle für den Tischzustand; Reservierungen und Aufgaben lesen daraus.
- Eine Änderung wird ganz oder gar nicht übernommen – etwa keine Umbenennung, wenn die gleichzeitige Deaktivierung an bestehenden Reservierungen scheitert.
- Bestehende Tische wurden samt vorhandener Historie übernommen; jeder Tisch hat einen nachvollziehbaren Anfangszustand.
- Gleichzeitige Änderungen am selben Tisch werden erkannt und mit einem Konflikt (`409`) abgelehnt; die Historie bleibt dadurch widerspruchsfrei. Die Änderung muss erneut versucht werden. Der Versionsstand bleibt intern und wird nicht nach außen gegeben.
- Der Wechsel zwischen Standard- und Gemeinschaftstisch ist über die API möglich. Wie bei der Deaktivierung wird er in beide Richtungen abgelehnt (`409`), solange künftige Reservierungen für den Tisch bestehen.

**Später:**

- Der Wechsel vom Standard- zum Gemeinschaftstisch soll geplant werden können und greift dann nach der letzten gültigen Reservierung. Das hängt mit zeitlich geplanten Bestandsänderungen und Stornierungen von Reservierungen zusammen.

**Bewusst nicht vorgesehen:**

- Form und Kapazitäten eines Tisches werden beim Anlegen festgelegt und sind danach unveränderlich; Änderungsversuche werden ignoriert. Ein Tisch wird nicht umgebaut, und Stühle werden nicht weggenommen, nur weil es technisch möglich wäre. Wird ein anderer Tisch benötigt, wird der bisherige deaktiviert und ein neuer angelegt.

**Kombinationen und Auflösung:**

- Werden Tische zusammengestellt oder wieder getrennt, hält die Historie das je beteiligtem Tisch als Änderung seines Aufbaustatus fest.
- Beispiel Auflösung: Ein Teil der Tische bleibt aufgebaut, die übrigen werden weggeräumt.
- Die bestätigte Kombinationsmöglichkeit wird künftig im Layout historisiert. Ob auch das tatsächliche Zusammenstellen und Auflösen als eigenes Ereignis erfasst wird, ist gesondert zu entscheiden.

#### Das Grundproblem: Feste 4er-Tische vs. Realität

Startet man mit rein statischen 4-Personen-Tischen, entsteht ein massives Effizienzproblem:

- Ein Großteil der Restaurantbesucher kommt zu zweit (ca. 45–60 % aller Buchungen).
- Werden 2 Personen an einen statischen 4er-Tisch gesetzt, verliert das Restaurant 50 % seiner Sitzplatzkapazität in diesem Slot.
- Größere Gruppen (5, 6 oder 8 Personen) könnten gar nicht platziert werden, ohne Tische ad-hoc zusammenzuschieben.

#### Best-Practice-Lösungsansatz: Das modulare 2er-Raster (Table Clustering)

Die Gastronomie-Industrie nutzt primär ein Baukastenprinzip auf Basis von 2-Personen-Tischen (2-Tops):

1. **Atomare Einheit (2-Top):** Quadratische Tische (z. B. 70 × 70 cm oder 80 × 80 cm) für 2 Personen.
2. **Kombinierbarkeit:** Zwei benachbarte 2er-Tische bilden bei Bedarf einen 4er-Tisch. Drei Tische ergeben einen 6er-Tisch.
3. **Feste Großtische:** Spezifische Einheiten (z. B. runde Familientische für 6–8 Personen), die baulich nicht getrennt werden können.

#### Entwicklungsstufen für die Allokations-Engine

- **Stufe 1 (MVP-Start): Feste Tischgrößen mit `min_capacity` und `max_capacity`**
  - Ein 4er-Tisch hat z. B. `min_capacity: 3` und `max_capacity: 4`.
  - 2 Personen dürfen diesen Tisch zur Stoßzeit nur buchen, wenn keine 2er-Tische mehr existieren oder als „Last-Minute-Auffüllung“.
- **Stufe 2 (Produktionsstandard): Virtuelle Tischkombinationen (`TableCombination`)**
  - Das System prüft bei einer 6-Personen-Gruppe automatisch, ob Tisch 3 + Tisch 4 + Tisch 5 im selben Zeitfenster zusammenhängend frei sind.

#### Zielkonzept: Tischverwaltung und feste Zuordnungen

Derzeit wird der Tischbestand beim Start aus einer Konfigurationsdatei geladen. Ziel ist eine Verwaltung über API und Datenbank, zunächst für ein Restaurant pro Installation. Die Datei kann künftig zur initialen Einrichtung dienen; danach ist die Datenbank die maßgebliche Quelle. Ob und wie ein Import erfolgt, ist noch festzulegen. Das frühere TODO zum Neuladen der Datei zur Laufzeit ist damit für die laufende Verwaltung zurückgestellt.

- **`TableController`:** API-Anfragen für die Tischverwaltung entgegennehmen, Eingaben prüfen und Ergebnisse oder Fehler zurückgeben.
- **`TableService`:** Regeln für das Anlegen, Ändern und Deaktivieren von Tischen sowie die Behandlung betroffener Reservierungen koordinieren.
- **Tisch-Historie:** Tischbestand und Status als Ereignisse dauerhaft speichern; der aktuelle Zustand wird daraus abgeleitet (siehe 1.2.4).
- **Identität und Bestand:** Jeder physische Tisch erhält beim Anlegen eine dauerhafte interne ID sowie eine unabhängig änderbare sichtbare Bezeichnung. Kapazitäten, Form und gegebenenfalls Gemeinschaftsnutzung werden je Tisch beim Anlegen konfiguriert; Kapazitäten und Form sind danach unveränderlich (siehe 1.2.4). IDs werden nicht wiederverwendet; historische Zuordnungen bleiben erhalten.
- **Reservierungen:** Tischzuordnungen dauerhaft speichern und die Belegung für Zeiträume nachvollziehbar machen. Für bestehende Reservierungen ohne feste Zuordnung ist ein Übergangskonzept erforderlich.
- **Buchbarkeit und Aufbau:** Buchbarkeit und physischer Aufbauzustand getrennt verwalten. Die Service-Übersicht zeigt die Zustände und anstehende Aufgaben wie Aufstellen oder Wegräumen; das Personal kann Aufgaben als erledigt markieren.
- **Deaktivierung:** Vor einer Änderung betroffene zukünftige Reservierungen und mögliche Ersatztische anzeigen. Umplanung oder Absage erfolgt bewusst; automatische Absagen sind zunächst nicht vorgesehen. Inaktive Tische bleiben für historische Zuordnungen erhalten.
- **Konsistenz:** Buchung, Tischzuweisung und Bestandsänderungen müssen gegen parallele Änderungen und Doppelbelegung transaktional abgesichert werden.
- **Später:** Zeitlich geplante Bestandsänderungen und gegebenenfalls aktive Benachrichtigungen für das Service-Team.

### 1.3 Kern-Features

#### A. Interaktiver Raum- & Tischplan

- **Gästeansicht:** Auswahl von Präferenzen (z. B. Fensterplatz, ruhiger Bereich, Barrierefreiheit) oder automatische Zuteilung des besten Tisches.
- **Betreiber-Dashboard:** Drag-and-Drop-Editor zur Konfiguration des Gastraums (Tische, Bar, Außenbereich, Kombinierbarkeits-Regeln benachbarter Tische).
- **Position als Grundlage für Kombinationen:** Mit dem Raumplan erhalten Tische ihre Position. Erst damit lässt sich festlegen, welche Tische benachbart sind und zusammengestellt werden dürfen (offene Punkte aus 1.2.3).

#### B. Reservierungs-Engine & Allokations-Algorithmus

- **Best-Fit-First-Zuweisung:** Buchungen werden so verteilt, dass der Kapazitätsverlust `Waste = Tischkapazität − Gästeanzahl` minimiert wird.
- **Time-Slot-Management:** Standard-Slots (z. B. 90 Min für Mittagessen, 120 Min für Abendessen) mit konfigurierbarem Reinigungspuffer (z. B. 15 Min).
- **No-Show-Prävention:** Automatisierte Bestätigungen via E-Mail und SMS mit Kalender-Einladung (.ics) sowie Stornolinks. Optional: Kreditkarten-Preauthorization für Freitag-/Samstagabend.

#### C. Kapazitäts-Heatmap & Live-Auslastung

- Aggregierte Visualisierung der Auslastung über den Tagesverlauf.
- Öffentliche oder interne Statusanzeige (z. B. für Kantinen/Großgastronomie: „Aktuelle Auslastung: 65 % – geringe Wartezeit“).

#### Fachliche Regeln für Raumplan und Tischkombinationen

- **Physische Eigenschaften sind unveränderlich:** Form, Kapazitäten, Breite, Tiefe und Höhe eines Tisches werden beim Anlegen festgelegt. Bestehende Tische erhalten für die neuen Maße Standardwerte je Form.
- **Position ist veränderlich:** Tische werden im Layout einer Zone zugeordnet, verschoben und gedreht. Änderungen an Platzierungen und bestätigten Kombinationsmöglichkeiten gehören zur Layout-Historie, nicht zur Tisch- oder Zonenhistorie. Positionen werden in Zentimetern gespeichert, nicht in Pixeln.
- **Zonen** (z. B. Innenraum, Terrasse) sind eigene Objekte mit eigener Historie, zunächst als Rechtecke.
- **Kombinierbarkeit:** Nur quadratische und rechteckige Tische gleicher Höhe sind kombinierbar; runde, nicht näher bestimmte und Gemeinschaftstische sind ausgeschlossen. Der Editor schlägt benachbarte Tische als Kombination vor; kombinierbar sind nur die vom Betreiber bestätigten Kombinationen.
- **Kapazität einer Kombination:** Sie wird gesondert festgelegt und darf die Summe der Einzelkapazitäten nicht überschreiten. An zusammengeschobenen Kanten können Stühle wegfallen. Der Editor schlägt einen Wert vor, der Betreiber bestätigt ihn.
- **Gültigkeit:** Eine bestätigte Kombination kann durch spätere Änderungen ungültig werden, etwa wenn ein Tisch verschoben oder deaktiviert wird. Sie bleibt erkennbar, wird aber nach der Umstellung der Allokation nicht gebucht. Änderungen werden nicht allein wegen der Kombination blockiert; bestehende Reservierungen sind gesondert zu berücksichtigen.
- **Bis dahin:** Die Allokation kombiniert derzeit beliebige freie Tische und rechnet mit der Summe ihrer Kapazitäten. Beides wird mit dem Raumplan durch die bestätigten Kombinationen ersetzt.

#### Raumplan: Architektur und weitere Ausarbeitung

**Abgestimmte Richtung:**

- **Getrennte Verantwortlichkeiten:** Die Tisch-Historie beschreibt den physischen Tisch und seinen Zustand, die Zonenhistorie die Zone und ihre Eigenschaften. Ein eigener Layout-Event-Stream beschreibt, welche Tische in welchen Zonen stehen, ihre Positionen und Drehungen sowie bestätigte Kombinationsmöglichkeiten. Tische und Zonen werden über ihre stabilen IDs referenziert.
- **Anschluss an den bestehenden Ansatz:** Tisch- und Zonenhistorie bleiben bestehen. Auf `feat/floor-plan` sind Zonen, der Layout-Stream mit Platzierungen und das Floorplan-Read-Model umgesetzt (siehe „Stand der Umsetzung“ weiter unten). Zeitlich geplante Layouts mit Prioritäten sind noch nicht implementiert.
- **Modulstruktur (vier Teile):**
  - `src/table/` (`Table` / `TableHistory`): der physische Tisch als Möbelstück, ohne Position.
  - `src/zone/` (`Zone` / `ZoneHistory`, `ZoneService`, `GET/POST /zones`, `PATCH /zones/:zoneId`): reine Zonenverwaltung, ohne Abhängigkeit von Tisch oder Layout. `zone.ts` enthält nur `Zone`.
  - `src/layout/` (`Layout` / `LayoutHistory`, `LayoutService`, `TablePlacement`): ein benanntes Layout mit `activeFrom` / `activeUntil` und seinen Platzierungen. Platzierungen werden als `TABLE_PLACED` / `TABLE_UNPLACED` in der Layout-Historie festgehalten; `updatePlacements` ändert mehrere Platzierungen atomar unter `withLockedLayouts`. Die Ereignis-, Repository- und View-Dateien liegen wie bei den Zonen in `src/layout/history/`.
  - `src/floorPlan/` (`FloorPlanService`, `GET /floorplan[?layoutId=]`): reine Lese- bzw. Abfrageschicht, die das aktive oder gewählte Layout mit Zonen, Platzierungen und `unplacedTables` zum Raumplan zusammensetzt.
- **Zonenfarben:** Eine Farbe ist bei der Zonenverwaltung als Zoneneigenschaft vorgesehen; sie ist noch nicht implementiert. Änderungen gehören in die Zonenhistorie. Ihre Darstellung im SVG-Raumplan folgt mit dem Frontend; Farbformat und Änderungsverhalten werden im API-Vertrag festgelegt.
- **Layout und Projektion:** Ein Layout verbindet Zonen und Tische und wird über `GET /floorplan` sichtbar; mit dem optionalen Parameter `?layoutId=` lässt sich ein bestimmtes Layout wählen. Ein Tisch darf innerhalb eines Layouts höchstens einmal platziert sein. Diese Regel wird derzeit beim Replay in `LayoutViewService` durchgesetzt: `TABLE_PLACED` ersetzt eine vorhandene Platzierung desselben Tisches, `TABLE_UNPLACED` entfernt sie. Wird später eine persistente Projektion `table_placements` ergänzt, sichert zusätzlich `UNIQUE (layout_id, table_id)` die Regel ab. Bis dahin werden die Platzierungen im Speicher aus der Layout-Historie abgeleitet. Die Historie muss rekonstruierbar bleiben; ein bloßes Überschreiben des letzten Projektionsstands genügt für historische Abfragen nicht.
- **Auswahl des aktiven Layouts:** Ohne `layoutId` zeigt `GET /floorplan` das Layout, das zum aktuellen Zeitpunkt gilt: Es muss aktiv sein (`isActive`), und der Zeitpunkt muss im halboffenen Zeitraum `[activeFrom, activeUntil)` liegen. Treffen mehrere Layouts zu, gewinnt das mit dem spätesten `activeFrom`, bei Gleichstand die höchste `id`. Gibt es kein passendes Layout, bleiben die Zonen ohne Tische und alle Tische stehen in `unplacedTables`. Prioritäten und wiederverwendbare Einplanungen (`LayoutSchedule`) sowie eine Abfrage zu einem Zeitpunkt (`?at=`) sind ein späterer Schritt.
- **Geometrie und API:** `width`, `depth`, `height`, `x` und `y` tragen keine Einheit im Namen; Maße und Positionen sind in Zentimetern im OpenAPI-Vertrag dokumentiert. `x` und `y` bezeichnen die obere linke Ecke des Tisches nach der Drehung, in Zentimetern und relativ zur Zone; erlaubt sind `0 | 90 | 180 | 270`. Runde Tische haben gleiche Breite und Tiefe. Ein Tisch muss vollständig in seiner Zone liegen, Überlappungen im Backend werden abgelehnt und berührende Kanten sind erlaubt; diese Prüfungen sind in `updatePlacements` umgesetzt und werden anhand des Endzustands geprüft.
- **Änderungen:** Mehrere Positionen sollen atomar mit gemeinsamer Begründung geändert und anhand ihres Endzustands geprüft werden, damit etwa zwei Tische ihre Plätze tauschen können. Prüfungen und Speicherung müssen auch bei gleichzeitigen Änderungen konsistent bleiben: Die Eindeutigkeit von Layout und Tisch allein verhindert keine Überlappung zweier verschiedener Tische.
- **Zugriff und Bestand:** Zonen- und Layoutverwaltung sind `STAFF` und `ADMIN` vorbehalten. Entgegen der bisher vorgesehenen Beschränkung der Raumplan-API ist `GET /floorplan` aktuell öffentlich; die gewünschte Zugriffspolitik und der Umfang der öffentlich sichtbaren Daten müssen geklärt werden. Bestehende Tische bleiben zunächst ohne Platzierung; es wird keine Standardzone angelegt. Maße für neue Tische müssen angebbar sein; formabhängige Standardmaße für bestehende Tische sind vor dem Produktiveinsatz fachlich zu prüfen.

**Stand der Umsetzung auf `feat/floor-plan`:**

- **Erledigt:**
  - Zonen: Event Store, View, Service und Routen (`GET/POST /zones`, `PATCH /zones/:zoneId`, `STAFF`/`ADMIN`).
  - Layout: Event Store, View, Service und Routen (`GET /layouts`, `GET /layouts/:layoutId`, `POST /layouts`, `PATCH /layouts/:layoutId`, `PATCH /layouts/:layoutId/placements`, `STAFF`/`ADMIN`) mit `activeFrom` / `activeUntil`, `TABLE_PLACED` / `TABLE_UNPLACED` und atomarem `updatePlacements`.
  - FloorPlan: Read-Model in `src/floorPlan/` und öffentliches `GET /floorplan[?layoutId=]`.
  - Tischmaße sind frei in der Tischkonfiguration angebbar und werden im Erstellungsereignis gespeichert; alte Ereignisse erhalten beim Replay formabhängige Standardmaße. Die angenommenen Maße müssen vor dem Produktiveinsatz überprüft werden; eine individuelle Korrektur von Bestandsmaßen ist noch nicht implementiert. Platzierte Tische im Floorplan enthalten Name, Form, Maße und Kapazitäten.
  - Neue Layouts sind standardmäßig inaktiv. Der Service liest bei Layoutänderungen intern eine Stream-Version und prüft sie vor dem Schreiben unter Sperre erneut; erkannte Schreibkonflikte ergeben `409`. Veraltete Client-Stände werden derzeit nicht erkannt und können Änderungen überschreiben. ETag/If-Match ist für später vorgesehen.
  - OpenAPI: Gesamt-Spezifikation in `restaurant-app/openapi/openapi.yaml` (OpenAPI 3.1.0) für alle Backend-Routen.
  - Unit-, Integrations- und Cucumber-BDD-Tests sind vorhanden. Die Prüfung der Zonengrenzen und Überlappungen (AABB) ist umgesetzt; bestätigte Kombinationen fehlen noch.
- **Nach dem Durchstich:** Prüfung der Zonengrenzen und Überlappungen (AABB) ist erledigt. Danach bestätigte Kombinationen (`COMBINATION_CONFIRMED` / `COMBINATION_REMOVED` in `LayoutHistory`) mit `isValid`. Anschließend die SVG-Ansicht im Frontend (Schritt 3) und der Editor (Schritt 4). Später Prioritäten und Einplanungen (`?at=`).

**Vor der jeweiligen Umsetzung noch zu klären:**

- **Zeitliche Planung:** Künftige und vorübergehende Aufstellungen sowie eine Abfrage zu einem Zeitpunkt sind gewünschte Ausbaurichtungen. Gültigkeitsintervalle, historische Korrekturen und die Frage, ob frühere Wissensstände abgefragt werden müssen, sind noch festzulegen. Prioritäten und Overlays sind Ideen, keine Voraussetzung für das erste Layout.
- **Reservierungen:** Regeln für Verschieben, Deaktivieren und Layoutwechsel bei laufenden oder zukünftigen Reservierungen festlegen, einschließlich Reservierungen über einen Layoutwechsel hinweg. Die bestehende Sperre für Deaktivierung und Zustandswechsel bleibt bis zu einer bewussten Änderung erhalten; Positionsänderungen sind bereits möglich, berücksichtigen Reservierungen aber noch nicht.
- **Geometrie von Kombinationen:** Nachbarschaft, erforderliche Kantenüberdeckung und mögliche Abstands- bzw. Bewegungspuffer fachlich bestimmen. Ein Abstand von 30 cm ist lediglich ein Vorschlag. Ebenfalls klären, wie Zonengrößenänderungen und Deaktivierungen mit bestehenden und künftigen Layouts zusammenspielen.
- **Konsistenz und Historie:** Transaktions- und Sperrkonzept für Layout-, Tisch- und Zonenänderungen einschließlich paralleler Reservierungen ausarbeiten. Festlegen, wie historische Layouts bei späteren Änderungen und beim Deaktivieren eines Tisches erhalten bleiben und ob Reservierungen zusätzlich Namen oder Bezeichnungen als Snapshot benötigen.
- **Deaktivierung im Raumplan:** Geplant ist, die Deaktivierung eines Tisches oder einer Zone bei Platzierungen im aktuell ausgewählten Layout zu blockieren, bis diese entfernt sind. Andere Layouts bleiben unverändert; wird später ein solches Layout aktiv, werden deaktivierte Tische beziehungsweise Zonen als inaktiv angezeigt. Diese Schutzprüfung ist noch nicht implementiert und benötigt ein gemeinsames Transaktions- und Sperrkonzept.
- **Später:** Zeitliche Sonderaufstellungen; deren genaues Datenmodell und ihr Umfang sind noch offen.
- **Regelbasierte Layout-Planung (geplant, eigener Folge-Branch `feat/floor-plan-scheduling`):** `isActive` wird von den Gültigkeitsregeln getrennt: `default`, `weekdays`, `annualDate` und `dateRange`. Treffen mehrere Regeln zu, entscheidet Spezifität bzw. Priorität in der Restaurant-Zeitzone (`Europe/Berlin`). Das Deaktivieren des letzten aktiven `default`-Layouts wird verhindert.

#### Frontend

- Das Frontend liegt im selben Repository unter `restaurant-web/`, das Backend unter `restaurant-app/` (Monorepo). Beide haben eine eigene `package.json`, Pipeline und Deployment-Einheit.
- Technologie: React mit Next.js, nach Möglichkeit als statischer Export.
- Der Raumplan wird als SVG gezeichnet; Tische sind eigene Elemente, die sich anklicken, verschieben und per Tastatur bedienen lassen. Dieselbe Ansicht dient später für Belegungsstatus, Editor und Heatmap.
- Backend und Frontend sollen einen API-Vertrag (OpenAPI) teilen. Die Generierung der Frontend-Typen und die automatische Prüfung der Backend-Antworten gegen den Vertrag sind noch umzusetzen.

#### Umsetzungsplan

Die Schritte werden einzeln ausgeliefert, jeweils mit einem BDD-Szenario als Systemtest zu Beginn.

1. **Status und Stornierung von Reservierungen** (Backend).
   - **Erreicht:** Eine neue Reservierung ist unbestätigt (`PENDING`) und durchläuft dann bestätigt (`CONFIRMED`), platziert (`SEATED`) und abgeschlossen (`COMPLETED`); storniert (`CANCELLED`) ist aus unbestätigt und bestätigt möglich, nicht erschienen (`NO_SHOW`) aus bestätigt. Andere Übergänge werden abgelehnt (`409`). Unbestätigte, bestätigte und platzierte Reservierungen belegen ihren Tisch; die übrigen geben ihn sofort frei, ohne Reinigungspuffer. Die Belegung schließt das Ende der Sitzdauer ein: Bei 100 Minuten ist ein Tisch nach einer Reservierung um 12:00 auch um 13:40 noch belegt und erst danach wieder frei, damit sich zwei Belegungen nie berühren. Verfügbarkeit, Kalender, Buchung, Deaktivierung, Wechsel zum Gemeinschaftstisch und Aufgaben berücksichtigen nur belegende Reservierungen. Reservierungen, die zum Prüfzeitpunkt noch laufen, blockieren die Deaktivierung und den Wechsel zum Gemeinschaftstisch ebenso wie künftige. Bestehende Reservierungen wurden als bestätigt übernommen. Neue Endpunkte: `GET /reservations/{id}` und `PATCH /reservations/{id}/status`; `POST /reservations` liefert ID und Status der neuen Reservierung.
   - **Offen:** Unbestätigte Reservierungen verfallen noch nicht automatisch. Die Bestätigung durch den Gast (Link in der E-Mail) folgt mit der Bestätigung per E-Mail. Offene Aufgaben einer stornierten Reservierung bleiben bestehen. `GET /reservations` listet nur belegende Reservierungen; stornierte werden für das Dashboard gesondert abrufbar.
   - **Bewusst später:** Eine platzierte Reservierung (`SEATED`) belegt ihren Tisch nur für die geplante Sitzdauer, nicht bis zum Abschluss. Bleiben Gäste länger, gilt der Tisch danach als frei und kann erneut gebucht werden. Die tatsächliche Belegung kommt mit der Live-Auslastung (1.3 C) und dem Dashboard.
2. **Raumplan im Backend:** Zonen, Maße, Layout mit Positionen und Kombinationen sowie `GET /floorplan` (optional mit `?layoutId=`). Der aktuelle Stand steht unter „Stand der Umsetzung auf `feat/floor-plan`“ in 1.3. Zunächst Zonen und deren Historie, dann Layout und Platzierung, danach bestätigte Kombinationen schrittweise ergänzen. Jeder Baustein beginnt mit einem BDD-Szenario; während der Entwicklung können Szenarien mit `@planned` gekennzeichnet werden. Die zeitliche Planung und weitere offene Regeln werden wie oben beschrieben konkretisiert.
3. **Frontend-Grundgerüst** mit eigener Pipeline und einem Raumplan, der zunächst nur anzeigt.
4. **Raumplan-Editor:** Tische verschieben, Kombinationen bestätigen. Die Allokation nutzt danach nur noch bestätigte Kombinationen.
   Ideen für das Dashboard (Schritt 5):
   - **Abschluss durch das Personal:** Haben die Gäste bezahlt und den Tisch verlassen, markiert das Personal die Reservierung als abgeschlossen (`COMPLETED`). Erst damit ist der Tisch tatsächlich frei.
   - **Metriken zur Sitzdauer:** Mit den Zeitpunkten der Statuswechsel (platziert, abgeschlossen) lässt sich die tatsächliche Belegung mit der geplanten Sitzdauer vergleichen und die Sitzdauer anpassen. Dafür müssen die Statuswechsel mit Zeitpunkt gespeichert werden, etwa als Historie.
   - **Ausweichtische:** Bis zu zwei Tische bleiben frei, damit eine Gruppe ausweichen kann, wenn ihr Tisch noch belegt ist. Offen ist, welche Größen zurückgehalten werden und ab wann sie für normale Buchungen freigegeben werden, etwa kurz vor dem Zeitpunkt.
5. **Zeitfenster und Reinigungspuffer, Anmeldung für das Personal, Buchung für Gäste, Dashboard, Auslastung und Bestätigung per E-Mail.** SMS und Kreditkarten-Vorautorisierung folgen in einer späteren Phase.

### 1.4 Technische Anforderungen & Datenmodell

#### Entitäten & Schemavorschlag

Die folgende ursprüngliche Ideenskizze ist **kein verbindliches oder aktuelles Datenbankschema**. Insbesondere gehören Zonenzuordnung, Positionen und bestätigte Kombinationsmöglichkeiten zum Layout; für die Umsetzung gelten die Architekturentscheidungen aus 1.3 und das Prisma-Schema.

```sql
-- Einzelner physikalischer Tisch
CREATE TABLE tables (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    table_number VARCHAR(20) NOT NULL UNIQUE,
    capacity_min INT NOT NULL DEFAULT 1,
    capacity_max INT NOT NULL DEFAULT 2,
    zone_id UUID REFERENCES zones(id),
    is_active BOOLEAN DEFAULT TRUE,
    position_x FLOAT,
    position_y FLOAT
);

-- Regeln, welche Tische physikalisch zusammengeschoben werden können
CREATE TABLE table_combinations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(50), -- z.B. "Tisch 12 + 13 (4 Pers)"
    combined_capacity_max INT NOT NULL
);

CREATE TABLE table_combination_items (
    combination_id UUID REFERENCES table_combinations(id),
    table_id UUID REFERENCES tables(id),
    PRIMARY KEY (combination_id, table_id)
);

-- Reservierung
CREATE TABLE reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    guest_name VARCHAR(100) NOT NULL,
    guest_email VARCHAR(150) NOT NULL,
    guest_phone VARCHAR(50),
    guest_count INT NOT NULL,
    start_time TIMESTAMP WITH TIME ZONE NOT NULL,
    end_time TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'CONFIRMED', -- CONFIRMED, SEATED, CANCELLED, NO_SHOW
    special_requests TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Zuordnung: Eine Reservierung kann einen Tisch ODER eine Tischkombination belegen
CREATE TABLE reservation_tables (
    reservation_id UUID REFERENCES reservations(id) ON DELETE CASCADE,
    table_id UUID REFERENCES tables(id),
    PRIMARY KEY (reservation_id, table_id)
);
```

#### API-Endpunkte

- `GET /api/v1/floorplan` (optional `?layoutId=`) – Liefert den Raumplan inklusive Tischkoordinaten und Kombinationsmöglichkeiten. Ohne `layoutId` wird das aktuell gültige Layout verwendet.
- `GET /api/v1/zones`, `POST /api/v1/zones`, `PATCH /api/v1/zones/{zoneId}` – Zonen auflisten, anlegen und ändern.
- Geplant: `GET /api/v1/layouts`, `POST /api/v1/layouts`, `PATCH /api/v1/layouts/{layoutId}`, `PATCH /api/v1/layouts/{layoutId}/placements` – Layouts auflisten, anlegen und ändern sowie Tische im Layout platzieren, verschieben und entfernen.
- `GET /api/v1/reservations/availability?at=...&quantity=...` – Ermittelt freie Slots. Berücksichtigt:
  - Einzeltische mit passender Kapazität (`capacity_min ≤ N ≤ capacity_max`).
  - Kombinierbare Tischcluster bei größeren Gruppen.
- `POST /api/v1/reservations` – Erstellt eine Buchung unter Verwendung von DB-Transaktionssperren (`SELECT ... FOR UPDATE`), um Race-Conditions/Doppelbuchungen auszuschließen.
- `PATCH /api/v1/reservations/{id}/status` – Status-Update für Servicekräfte (Check-in, Checkout, No-Show).

### 1.5 Definition of Done (DoD)

- Gäste können in unter 60 Sekunden einen freien Tisch buchen.
- Gruppen von 2 Personen blockieren zur Stoßzeit keine unteilbaren 4er- oder 6er-Tische, solange 2er-Kapazitäten verfügbar sind.
- Überbuchungen werden serverseitig über Transaktions-Locks sicher verhindert.
- Das Service-Team kann Reservierungen im Dashboard einsehen, Tischen zuweisen und den Belegungsstatus live anpassen.

## Phase 2: Menü- & Speisekarten-Optimierung

### 2.1 Zielsetzung & Scope

Verbesserung der Speisekartenansicht durch strukturierte Produktdaten, Filter nach individuellen Ernährungsbedürfnissen sowie transparente Informationen zu Nährwerten und Allergenen.

### 2.2 Kern-Features

- **Dynamischer Allergen- & Diätfilter:** Filterung nach Vegan, Vegetarisch, Halal etc. und Ausschluss der EU-14-Hauptallergene.
- **Nährwert- & Nachhaltigkeitsanzeige:** Kalorien, Makros und optionaler CO₂-Wert.
- **Dynamisches CMS:** Ausverkauf-Status („Sold Out“) und tageszeitabhängige Angebote (Lunch/Happy Hour).

### 2.3 Definition of Done (DoD)

- Speisekarte filtert unter 500 ms serverseitig oder clientseitig nach Allergen-Kombinationen.
- Gesetzlich vorgeschriebene Allergenkennzeichnungen werden barrierefrei dargestellt.

## Phase 3: Bestellung & Bezahlung (Self-Service)

### 3.1 Zielsetzung & Scope

Reduktion von Wartezeiten und Entlastung des Personals durch digitale Bestell- und Bezahlprozesse direkt am Tisch („Bring Your Own Device“) oder vorab zur Abholung („Click & Collect“).

### 3.2 Kern-Features

- **QR-Code-Ordering:** Tischspezifischer QR-Code öffnet die Web-App ohne Installationszwang. Synchronisierter Tisch-Warenkorb (Shared Basket).
- **Digital Split Payment:** Gäste teilen den Betrag nach verzehrten Speisen oder zu gleichen Teilen auf und zahlen via Apple Pay, Google Pay oder PayPal.
- **Kitchen Display Integration (KDS):** Bestellungen laufen direkt nach Gängen priorisiert am Küchen-Screen oder Bon-Drucker ein.

### 3.3 Definition of Done (DoD)

- Gesamter Bestellvorgang am Tisch in unter 3 Minuten ohne Login möglich.
- Rechnungsaufteilung (Split-Bill) schließt mathematisch immer auf 0 Cent Differenz ab.

## Empfohlener Tech-Stack & Architekturprinzipien

- **Frontend:** React / Next.js oder Vue / Nuxt mit mobile-optimiertem Layout für Gäste und Desktop-Ansicht für Servicekräfte.
- **Backend:** Node.js (TypeScript), Go oder Python (FastAPI/Django) mit PostgreSQL für relationale Integrität und Constraints.
- **Echtzeit-Synchronisation:** WebSockets oder SSE (Server-Sent Events) für Tischstatus und Live-Küchenansicht.
- **Transaktionssicherheit:** Row-Level Locks bei Reservierungsanfragen, um Doppelbelegungen im Millisekundenbereich zu verhindern.

## Betrieb & Deployment

Dieser Abschnitt gilt phasenübergreifend: Jedes Feature muss im produktiven Betrieb lauffähig bleiben. Ziel ist eine Pipeline, die von `main` aus automatisch ausrollt und sich später auch auf andere Plattformen übertragen lässt.

### Grundsätze

- **Das Container-Image ist die Auslieferungseinheit des Backends.** Es wird einmal gebaut und getestet und dann unverändert auf jeder Plattform betrieben. Plattformspezifisch ist nur eine dünne Konfiguration (derzeit `restaurant-app/fly.toml`). Das Frontend wird unabhängig als statischer Export oder eigenes Container-Image ausgeliefert.
- **Eine Installation pro Restaurant.** Jedes Restaurant erhält eine eigene App-Instanz und eine eigene Datenbank; der Tischbestand wird beim ersten Start aus `config/tables.json` angelegt.
- **Schnittstelle zur Plattform:** `NODE_ENV=PROD`, `PORT` und `DATABASE_URL` (als Secret). Benötigt wird PostgreSQL 18; lokal, in der CI und in Produktion läuft dieselbe Hauptversion.
- **Migrationen laufen vor dem Start der neuen Version** und sind auf `main` unveränderlich (Vorwärts-Migrationen mit Datenübernahme).
- **Minimale Kosten:** Die App fährt bei Leerlauf herunter und startet bei der nächsten Anfrage.

### Erreicht

- Produktion läuft auf Fly.io in Frankfurt: die App (`my-restaurant-app`) und PostgreSQL 18 als eigene App (`restaurant-db`) mit dauerhaftem Volume.
- Die App nutzt einen eigenen Datenbanknutzer ohne Sonderrechte, dem nur die eigene Datenbank gehört.
- Die Datenbank ist nicht öffentlich erreichbar, nur im privaten Netz.
- Die App läuft vorerst privat ohne öffentliche IP und ist nur über das private Netz (Flycast) erreichbar.
- Es läuft genau eine Instanz; gleichzeitige Anfragen sind pro Instanz begrenzt, damit die Datenbank nicht überlastet wird.
- Die Migrationen werden beim Start des Containers angewendet.
- **Backups:** Ein GitHub-Workflow ist für regelmäßige Datenbank-Dumps sowie vor Migration und Deployment eingerichtet; ein monatlicher Wiederherstellungstest ist vorgesehen.

### Nächste Schritte

- **Automatisches Deployment von `main`:** Nach erfolgreichen Tests baut die Pipeline das Image und rollt es aus. Das Image wird in einer Registry abgelegt, damit es auch für andere Plattformen bereitsteht.
- **Migrationen als eigener Deploy-Schritt:** Schlägt eine Migration fehl, wird nicht ausgerollt und die bisherige Version läuft weiter. Zugleich verkürzt sich der Start von rund 20 auf wenige Sekunden.
- **Kosten senken:** Auch die Datenbank fährt bei Leerlauf herunter.

### Backend-Authentifizierung: schrittweise Umsetzung

Die Authentifizierung wird in kleinen, jeweils überprüfbaren Schritten ergänzt. Für die erste Ausbaustufe können nur registrierte und angemeldete Nutzer Reservierungen anlegen. Gastreservierungen werden bewusst zurückgestellt, bis der registrierte Ablauf zuverlässig funktioniert. Die Reservierungsrouten werden erst dann mit Rollen geschützt, wenn Registrierung, Token-Ausgabe und Token-Prüfung zusammen funktionieren.

1. **Verträge festlegen (erste Ausbaustufe):** Für Reservierungen ist zunächst ein registrierter `USER` mit gültigem Login-Token erforderlich; das bestehende erforderliche `Reservation.userId` bildet diese Zuordnung ab. Gastreservierungen sind ausdrücklich nicht Teil dieser Ausbaustufe. E-Mail-/Telefon-Verifikation (Bestätigung der Kontaktdaten) ist von der Prüfung eines Login-Tokens zu unterscheiden. Der Login verwendet ein HS256-JWT mit einer Laufzeit von einer Stunde. Logout und vorzeitiger Token-Widerruf sind zunächst nicht implementiert.
2. **Security-Bausteine absichern (abgeschlossen):** `security.ts` ist mit Unit-Tests für Passwort-Hashes, E-Mail-/Telefon-Verschlüsselung und Blind-Indizes, TOTP, Token-Funktionen und Schlüsselrotation abgedeckt. Die Tests prüfen außerdem ungültige Hashes und manipulierte Ciphertexte. Testnamen und Quellcode bleiben Englisch. Geprüft mit `npm exec -- jest --runInBand --coverage=false src/auth/security.test.ts` (10 Tests bestanden) und isoliertem TypeScript-Check für Modul und Tests.
3. **Persistenz bauen (implementiert, DB-Integrationstest offen):** Auth-Repository an die `auth`-Datenbank und das User-Schema anbinden. Die Produktionsverdrahtung nutzt den separaten `auth_service`-Prisma-Client; Tests prüfen die In-Memory-Persistenz. Integrationstests sollen Speicherung, Suche nach normalisierten Kontaktdaten und doppelte Registrierungen mit PostgreSQL absichern.
4. **Registrierung umsetzen (zweistufig, implementiert):** `POST /auth/register` nimmt zunächst nur Name und E-Mail an und erstellt einen nicht verifizierten `USER`. Ein zufälliger, befristeter E-Mail-Verifizierungstoken wird gehasht gespeichert. Bis ein Maildienst angebunden ist, wird der Klartexttoken nur außerhalb von `PROD` zurückgegeben; in `PROD` antwortet die Registrierung mit `503`, ohne einen Account anzulegen.
5. **Verifizierung und Login umsetzen (implementiert):** `POST /auth/verify` löst den einmalig verwendbaren E-Mail-Token ein, erfasst Telefonnummer und Passwort, setzt `is_email_verified` und `is_verified` und gibt unmittelbar ein einstündiges JWT aus. `is_phone_verified` bleibt `false`, da keine Telefonverifizierung stattfindet. `POST /auth/login` weist nicht verifizierte Accounts ab; `GET /auth/verify` prüft weiterhin ein Login-JWT. Tokens laufen nach 24 Stunden ab. Wiederholungs-/Resend-Flow und E-Mail-Zustellung sind offen.
6. **Autorisierung anschließen (implementiert):** Authentifizierungs-Middleware setzt die verifizierte Identität und ihre Rollen auf dem Request. Fehlende oder ungültige Authentifizierung ergibt `401`, fehlende Rollenberechtigung `403`. Verfügbarkeit und Kalender bleiben öffentlich; Reservierungen erfordern eine Anmeldung. Tisch- und Aufgabenverwaltung sowie Statusänderungen sind `STAFF` und `ADMIN` vorbehalten.
7. **Reservierungsablauf absichern (implementiert):** Nutzer sehen nur eigene Reservierungen; `STAFF` und `ADMIN` sehen alle. Die Eigentumsprüfung erfolgt beim Lesen in der Datenbankabfrage, und neue Reservierungen werden immer der authentifizierten Identität zugeordnet. Belegungsabfragen berücksichtigen weiterhin alle Reservierungen. Die Liste zeigt wie bisher nur belegende Reservierungen im bestehenden Zeitraum. Gastreservierungen bleiben zurückgestellt.
8. **Admin-Ersteinrichtung und `STAFF`-Verwaltung (implementiert):** Existiert beim Start noch kein verifizierter `ADMIN`, erzeugt `AdminSetupStore` einen einmaligen, 30 Minuten gültigen Einrichtungslink (`/admin-setup#token=...`) im Log. Darüber kann ein erster Admin neu registriert (inkl. regulärer E-Mail-Verifizierung) oder ein bestehendes verifiziertes Konto hochgestuft werden. Über `GET /admin/users` (mit maskierten E-Mail-Adressen) und `PATCH /admin/users/:id/roles` (inkl. Schutz vor dem Entfernen des letzten Admins) können Admins im `/admin`-Bereich die `STAFF`-Rolle vergeben und entziehen.

**Offene Folgeaufgaben (TODOs):**

- **Defense in Depth im `AuthService`:** `listUsers()` und `updateUserRoles()` künftig zusätzlich zur Route-Middleware (`requireRole('ADMIN')` in `app.ts`) intern über einen übergebenen `AuthenticatedUser` gegen die `ADMIN`-Rolle absichern.
- **Mehrinstanzfähigkeit der Admin-Ersteinrichtung:** `AdminSetupStore` von In-Memory auf eine Datenbanktabelle (`token_hash`, `expires_at`) umstellen, damit mehrere App-Instanzen erkennen, ob bereits ein Setup-Token existiert, und ihn atomar verbrauchen können.
- **Admin-Rollen-Governance / Schutz vor Admin-Übernahme:** Klären und absichern, wie die Vergabe und der Entzug der `ADMIN`-Rolle über `PATCH /admin/users/:id/roles` begrenzt werden (z. B. `ADMIN`-Änderungen über die API sperren, `OWNER`-Rolle oder Vier-Augen-/Audit-Mechanismus), damit kein zweiter Admin andere Admins aussperren kann.
- **Zwei-Faktor-Authentifizierung:** Folgt separat.

Jeder Schritt gilt erst als abgeschlossen, wenn seine passenden Unit-, Integrations- oder API-Tests bestehen.

### Voraussetzungen für den öffentlichen Betrieb

- Anmeldung für das Personal; Reservierungen mit Namen und E-Mail-Adressen der Gäste und die Tischverwaltung dürfen nicht öffentlich zugänglich sein.
- HTTPS wird erzwungen.
- Begrenzung der Anfragen pro Client (Rate-Limiting).
- Eine konfigurierbare öffentliche Adresse für die Links der API; derzeit wird der interne Hostname der Maschine verwendet.
