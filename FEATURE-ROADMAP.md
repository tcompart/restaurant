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
- Die Allokation berücksichtigt dann nur noch Kombinationen aus zusammenhängenden Tischen (z. B. Tisch 3 + 4 + 5) und bevorzugt die kleinste passende Kombination.
- Falls Kombinationen später unabhängig von einer Reservierung bestehen sollen (z. B. eine Tischgruppe bleibt für mehrere Reservierungen eines Abends aufgebaut), wird die Kombination als eigenes Ereignis erfasst (zusammengestellt/aufgelöst).

#### 1.2.4 Tisch-Historie als Event-Stream

Jede Änderung an einem Tisch wird als Ereignis mit Begründung festgehalten. Daraus ergibt sich jederzeit der aktuelle Zustand eines Tisches und nachvollziehbar, wer wann was warum geändert hat.

**Ereignisse:** Tisch angelegt, umbenannt, aktiviert/deaktiviert, Aufbaustatus geändert, zwischen Standard- und Gemeinschaftstisch gewechselt. Eine Begründung ist bei jeder Änderung Pflicht.

**Erreicht:**

- Die Historie ist die einzige Quelle für den Tischzustand; Reservierungen und Aufgaben lesen daraus.
- Eine Änderung wird ganz oder gar nicht übernommen – etwa keine Umbenennung, wenn die gleichzeitige Deaktivierung an bestehenden Reservierungen scheitert.
- Bestehende Tische wurden samt vorhandener Historie übernommen; jeder Tisch hat einen nachvollziehbaren Anfangszustand.
- Gleichzeitige Änderungen am selben Tisch werden erkannt und mit einem Konflikt (`409`) abgelehnt; die Historie bleibt dadurch widerspruchsfrei. Die Änderung muss erneut versucht werden. Der Versionsstand bleibt intern und wird nicht nach außen gegeben.
- Der Wechsel zwischen Standard- und Gemeinschaftstisch ist über die API möglich. Wie bei der Deaktivierung wird er in beide Richtungen abgelehnt (`409`), solange künftige Reservierungen für den Tisch bestehen.
- Die Tisch-Historie liegt in einem zentralen Event Store (Tabelle `Event`), in dem jede Konsistenzgrenze einen eigenen, versionierten Stream hat (Stream-Typ und ID); heute ist das jeder Tisch, künftig der Raumplan je Restaurant. Den Zustand bildet je Stream-Typ eine Projektion mit genau einem Handler pro Ereignis. Der Raumplan mit Zonen, Tischen und Layouts kommt so als eigener Stream-Typ hinzu (siehe Konsistenzgrenzen in 1.3).
- Jedes Event erhält eine globale, lückenlose Position (Zählerzeile `EventPosition`, vergeben in Commit-Reihenfolge). Projektionen über viele Events oder mehrere Stream-Typen (z. B. später eine Übersicht aus Raumplan und Belegung) setzen auf einem gespeicherten Snapshot (Tabelle `Snapshot`, je Projektion und Projektionsversion) auf und lesen nur die Events nach dessen Position nach. Events werden nie geändert: Neue Formate entstehen über neue Event-Typen oder Upcasting beim Lesen, geänderte Projektionen über eine neue Projektionsversion.

**Später:**

- Der Wechsel vom Standard- zum Gemeinschaftstisch soll geplant werden können und greift dann nach der letzten gültigen Reservierung. Das hängt mit zeitlich geplanten Bestandsänderungen und Stornierungen von Reservierungen zusammen.

**Bewusst nicht vorgesehen:**

- Form und Kapazitäten eines Tisches werden beim Anlegen festgelegt und sind danach unveränderlich; Änderungsversuche werden ignoriert. Ein Tisch wird nicht umgebaut, und Stühle werden nicht weggenommen, nur weil es technisch möglich wäre. Wird ein anderer Tisch benötigt, wird der bisherige deaktiviert und ein neuer angelegt.

**Kombinationen und Auflösung:**

- Werden Tische zusammengestellt oder wieder getrennt, hält die Historie das je beteiligtem Tisch als Änderung seines Aufbaustatus fest.
- Beispiel Auflösung: Ein Teil der Tische bleibt aufgebaut, die übrigen werden weggeräumt.
- Später kann die Kombination selbst als eigenes Ereignis erfasst werden (zusammengestellt/aufgelöst); für den Start ist das nicht nötig.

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
- **Konsistenz:** Buchung und Tischzuweisung sind gegen Doppelbelegung transaktional abgesichert (Sperre `FOR UPDATE` auf der Table-Zeile). Das Deaktivieren eines Tisches und der Wechsel zwischen Standard- und Gemeinschaftstisch werden weiterhin mit 409 abgelehnt, solange laufende oder künftige Reservierungen bestehen. Das gilt auch mit dem Raumplan. Die Lücke bei einer gleichzeitigen Buchung wird geschlossen, indem diese Tischänderungen dieselbe Sperre (`FOR UPDATE`) auf der `Table`-Zeile nehmen und die Buchung unter der Sperre den Tischzustand erneut prüft.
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
- **Position ist veränderlich:** Tische werden verschoben und gedreht. Zone, Position und Drehung werden je Layout als Ereignis im Raumplan-Stream festgehalten (siehe Konsistenzgrenzen). Positionen werden in Zentimetern im Raum gespeichert, nicht in Pixeln.
- **Zonen** (z. B. Bar, Terrasse, Hauptsaal) sind wie Tische physischer Bestand des Raumplans und werden zunächst als Rechtecke modelliert. Layouts ordnen Tische in Zonen an, verändern die Zonen aber nicht.
- **Kombinierbarkeit:** Nur eckige Tische sind kombinierbar, runde nicht. Kombinierte Tische müssen die gleiche Höhe haben. Der Editor schlägt benachbarte Tische als Kombination vor; kombinierbar sind nur die vom Betreiber bestätigten Kombinationen.
- **Kapazität einer Kombination:** Sie ist nicht die Summe der Einzelkapazitäten, weil an den zusammengeschobenen Kanten Stühle wegfallen. Jede Kombination hat deshalb eine eigene Kapazität; der Editor schlägt einen Wert vor, der Betreiber bestätigt ihn.
- **Bis dahin:** Die Allokation kombiniert derzeit beliebige freie Tische und rechnet mit der Summe ihrer Kapazitäten. Beides wird mit dem Raumplan durch die bestätigten Kombinationen ersetzt.

#### Konsistenzgrenzen im Event Store (Architektur-Entscheidung)

Ein Stream schützt nur seine eigenen Regeln: Die erwartete Version erkennt gleichzeitige Änderungen am selben Stream, nicht über Streams hinweg. Die globale Position ordnet Events nur, sie prüft keine Regeln. Wären Tische, Zonen und Layouts eigene Streams, könnte etwa eine Zone verkleinert werden, während gleichzeitig ein Tisch hineingeschoben wird; beides ginge durch und der Tisch stünde außerhalb der Zone. Ebenso liefen Kopien derselben Zone in verschiedenen Layouts auseinander. Deshalb gibt es zwei Konsistenzgrenzen:

- **Raumplan:** Ein Stream je Restaurant enthält den physischen Bestand und alle Layouts. Zonen (z. B. Bar, Terrasse, Hauptsaal) und Tische (Name, Form, Maße, Kapazität, Gemeinschaftsnutzung, aktiv, Aufbaustatus) existieren real und unabhängig davon, wie gerade umgeräumt ist. Ein Layout ist eine Anordnung dieses Bestands (welcher Tisch steht wo in welcher Zone); wann welches Layout gilt (z. B. Datum oder Wochenende), wird ebenfalls als Ereignis festgehalten. Weil alles in einem Stream liegt, sind Regeln wie „Tisch liegt in seiner Zone“, „Tische überlappen nicht“ und „eine verkleinerte Zone passt weiterhin in allen Layouts“ hart abgesichert; konkurrierende Änderungen scheitern mit einem Konflikt und werden mit aktuellem Stand wiederholt. Raumpläne werden selten und von wenigen Personen geändert, daher sind Konflikte kaum zu erwarten. Der bisherige `TABLE`-Stream geht im Raumplan-Stream auf. Folgen davon:
  - Jede Tischänderung, auch jedes Aufstellen oder Wegräumen, erhöht die Version des Raumplans. Das ist selten, kann aber einen gleichzeitig laufenden Layout-Edit mit `409` abbrechen; er wird dann mit aktuellem Stand wiederholt.
  - Die `Table`-Zeile, auf der die Buchungssperre (`FOR UPDATE`) und die Fremdschlüssel der Reservierungen sitzen, entsteht heute nur beim Eröffnen eines `TABLE`-Streams. Künftig muss das Anlegen eines Tisches im Raumplan-Stream sie weiter anlegen.
  - Die bisherige Tisch-Historie wird per Migration in den Raumplan-Stream übernommen; Tisch-IDs bleiben erhalten.
- **Reservierung:** Reservierungsanfragen und Zuweisungen auf Tische. Eine Reservierung kennt nur die Tisch-ID; verfügbare Tische liest sie aus dem zu ihrem Zeitpunkt gültigen Layout der Raumplan-Projektion. Die harte Regel „keine Doppelbuchung“ braucht eine eigene Grenze, z. B. ein Belegungs-Stream je Tisch und Tag oder weiterhin die heutige Zeilensperre (`FOR UPDATE`) auf der `Table`-Zeile, die gleichzeitige Buchungen derselben Tische nacheinander prüft. Ein Stream je Reservierung allein schützt sie nicht. Reservierungen liegen derzeit noch relational, nicht im Event Store.
- **Übergänge zwischen beiden Grenzen:** Wird ein reservierter Tisch verschoben oder gilt ein anderes Layout, bleibt die Reservierung gültig (gleiche Tisch-ID). Fehlt ein reservierter Tisch im gültigen Layout, erkennt eine Projektion den Konflikt und meldet ihn zur Auflösung, statt die Änderung zu sperren. Das Deaktivieren eines Tisches und der Wechsel zwischen Standard- und Gemeinschaftstisch werden dagegen auch mit dem Raumplan weiterhin mit `409` abgelehnt, solange laufende oder künftige Reservierungen bestehen. Die bisherige Prüfung auf betroffene Reservierungen beim Ändern eines Tisches liest erst und schreibt dann; um die Lücke bei einer gleichzeitigen Buchung zu schließen, nehmen diese Tischänderungen dieselbe Sperre (`FOR UPDATE`) auf der `Table`-Zeile wie die Buchung, und die Buchung prüft den Tischzustand unter dieser Sperre erneut (siehe Zielkonzept in 1.2, Konsistenz).

#### Frontend

- Das Frontend liegt im selben Repository unter `restaurant-web/`, das Backend unter `restaurant-app/` (Monorepo). Beide haben eine eigene `package.json`, Pipeline und Deployment-Einheit.
- Technologie: React mit Next.js, nach Möglichkeit als statischer Export.
- Der Raumplan wird als SVG gezeichnet; Tische sind eigene Elemente, die sich anklicken, verschieben und per Tastatur bedienen lassen. Dieselbe Ansicht dient später für Belegungsstatus, Editor und Heatmap.
- Backend und Frontend teilen einen API-Vertrag (OpenAPI). Das Frontend erzeugt daraus seine Typen, das Backend prüft seine Antworten dagegen.

#### Umsetzungsplan

Die Schritte werden einzeln ausgeliefert, jeweils mit einem BDD-Szenario als Systemtest zu Beginn.

1. **Status und Stornierung von Reservierungen** (Backend).
   - **Erreicht:** Eine neue Reservierung ist unbestätigt (`PENDING`) und durchläuft dann bestätigt (`CONFIRMED`), platziert (`SEATED`) und abgeschlossen (`COMPLETED`); storniert (`CANCELLED`) ist aus unbestätigt und bestätigt möglich, nicht erschienen (`NO_SHOW`) aus bestätigt. Andere Übergänge werden abgelehnt (`409`). Unbestätigte, bestätigte und platzierte Reservierungen belegen ihren Tisch; die übrigen geben ihn sofort frei, ohne Reinigungspuffer. Die Belegung schließt das Ende der Sitzdauer ein: Bei 100 Minuten ist ein Tisch nach einer Reservierung um 12:00 auch um 13:40 noch belegt und erst danach wieder frei, damit sich zwei Belegungen nie berühren. Verfügbarkeit, Kalender, Buchung, Deaktivierung, Wechsel zum Gemeinschaftstisch und Aufgaben berücksichtigen nur belegende Reservierungen. Reservierungen, die zum Prüfzeitpunkt noch laufen, blockieren die Deaktivierung und den Wechsel zum Gemeinschaftstisch ebenso wie künftige. Bestehende Reservierungen wurden als bestätigt übernommen. Neue Endpunkte: `GET /reservations/{id}` und `PATCH /reservations/{id}/status`; `POST /reservations` liefert ID und Status der neuen Reservierung.
   - **Offen:** Unbestätigte Reservierungen verfallen noch nicht automatisch. Die Bestätigung durch den Gast (Link in der E-Mail) folgt mit der Bestätigung per E-Mail. Offene Aufgaben einer stornierten Reservierung bleiben bestehen. `GET /reservations` listet nur belegende Reservierungen; stornierte werden für das Dashboard gesondert abrufbar.
   - **Bewusst später:** Eine platzierte Reservierung (`SEATED`) belegt ihren Tisch nur für die geplante Sitzdauer, nicht bis zum Abschluss. Bleiben Gäste länger, gilt der Tisch danach als frei und kann erneut gebucht werden. Die tatsächliche Belegung kommt mit der Live-Auslastung (1.3 C) und dem Dashboard.
2. **Raumplan im Backend:** Zonen, Maße, Position, Kombinationen und `GET /zones/layout`.
3. **Frontend-Grundgerüst** mit eigener Pipeline und einem Raumplan, der zunächst nur anzeigt.
4. **Raumplan-Editor:** Tische verschieben, Kombinationen bestätigen. Die Allokation nutzt danach nur noch bestätigte Kombinationen.
   Ideen für das Dashboard (Schritt 5):
   - **Abschluss durch das Personal:** Haben die Gäste bezahlt und den Tisch verlassen, markiert das Personal die Reservierung als abgeschlossen (`COMPLETED`). Erst damit ist der Tisch tatsächlich frei.
   - **Metriken zur Sitzdauer:** Mit den Zeitpunkten der Statuswechsel (platziert, abgeschlossen) lässt sich die tatsächliche Belegung mit der geplanten Sitzdauer vergleichen und die Sitzdauer anpassen. Dafür müssen die Statuswechsel mit Zeitpunkt gespeichert werden, etwa als Historie.
   - **Ausweichtische:** Bis zu zwei Tische bleiben frei, damit eine Gruppe ausweichen kann, wenn ihr Tisch noch belegt ist. Offen ist, welche Größen zurückgehalten werden und ab wann sie für normale Buchungen freigegeben werden, etwa kurz vor dem Zeitpunkt.
5. **Zeitfenster und Reinigungspuffer, Anmeldung für das Personal, Buchung für Gäste, Dashboard, Auslastung und Bestätigung per E-Mail.** SMS und Kreditkarten-Vorautorisierung folgen in einer späteren Phase.

### 1.4 Technische Anforderungen & Datenmodell

#### Entitäten & Schemavorschlag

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

- `GET /api/v1/zones/layout` – Liefert den Raumplan inklusive Tischkoordinaten und Kombinationsmöglichkeiten.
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
- **Migrationen laufen vor dem Start der neuen Version** und sind auf `main` unveränderlich (Vorwärts-Migrationen mit Datenübernahme). Neue Migrationen werden mit `prisma migrate dev --create-only` erzeugt; ein dabei vorgeschlagenes Löschen von `Reservation_userId_fkey` (`DROP CONSTRAINT`) wird vor dem Anwenden entfernt.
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
5. **Verifizierung und Login umsetzen (implementiert):** `POST /auth/verify` löst den einmalig verwendbaren E-Mail-Token ein, erfasst Telefonnummer und Passwort, setzt `is_email_verified` und `is_verified` und gibt unmittelbar ein einstündiges JWT aus. `is_phone_verified` ist zu diesem Zeitpunkt noch `false`; die Telefonnummer wird bereits mit `libphonenumber-js` geprüft und im E.164-Format gespeichert (Standardland Deutschland). Sie kann anschließend optional bestätigt werden (siehe Schritt 10). `POST /auth/login` weist nicht verifizierte Accounts ab und verlangt bei eingerichteten zweiten Faktoren eine zusätzliche Bestätigung; `GET /auth/verify` prüft weiterhin ein Login-JWT. Tokens laufen nach 24 Stunden ab. Wiederholungs-/Resend-Flow und E-Mail-Zustellung sind offen.
6. **Autorisierung anschließen (implementiert):** Authentifizierungs-Middleware setzt die verifizierte Identität und ihre Rollen auf dem Request. Fehlende oder ungültige Authentifizierung ergibt `401`, fehlende Rollenberechtigung `403`. Verfügbarkeit und Kalender bleiben öffentlich; Reservierungen erfordern eine Anmeldung. Tisch- und Aufgabenverwaltung sowie Statusänderungen sind `STAFF` und `ADMIN` vorbehalten.
7. **Reservierungsablauf absichern (implementiert):** Nutzer sehen nur eigene Reservierungen; `STAFF` und `ADMIN` sehen alle. Die Eigentumsprüfung erfolgt beim Lesen in der Datenbankabfrage, und neue Reservierungen werden immer der authentifizierten Identität zugeordnet. Belegungsabfragen berücksichtigen weiterhin alle Reservierungen. Die Liste zeigt wie bisher nur belegende Reservierungen im bestehenden Zeitraum. Gastreservierungen bleiben zurückgestellt.
8. **Admin-Ersteinrichtung und `STAFF`-Verwaltung (implementiert):** Existiert beim Start noch kein verifizierter `ADMIN`, erzeugt `AdminSetupStore` einen einmaligen, 30 Minuten gültigen Einrichtungslink (`/admin-setup#token=...`) im Log. Darüber kann ein erster Admin neu registriert (inkl. regulärer E-Mail-Verifizierung) oder ein bestehendes verifiziertes Konto hochgestuft werden. Über `GET /admin/users` (mit maskierten E-Mail-Adressen) und `PATCH /admin/users/:id/roles` (inkl. Schutz vor dem Entfernen des letzten Admins) können Admins im `/admin`-Bereich die `STAFF`-Rolle vergeben und entziehen.

9. **Passwort zurücksetzen (implementiert):** Über `POST /auth/password-reset` erhalten verifizierte Konten einen einmal verwendbaren, eine Stunde gültigen Link per E-Mail (`/passwort-zuruecksetzen/#token=...`). Die Antwort ist für unbekannte Adressen identisch, und ein fehlgeschlagener Versand wird nur protokolliert, damit keine registrierten Adressen erkennbar werden. Eine neue Anfrage macht ältere Links ungültig. `POST /auth/password-reset/confirm` verbraucht den Token atomar und setzt das neue Passwort. Es wird der vorhandene Token-Typ `PASSWORD_RESET` genutzt. Hat das Konto einen zweiten Faktor, verbraucht dieser Aufruf den Link noch nicht und ändert das Passwort nicht; erst `POST /auth/password-reset/confirm/2fa` schließt den Reset nach erfolgreicher Prüfung ab (siehe Schritt 10).

10. **Telefonverifizierung und Zwei-Faktor-Authentifizierung (implementiert):** Die Zwei-Faktor-Authentifizierung ist optional und wird für `STAFF` und `ADMIN` nicht erzwungen.

   - **Telefonnummer bestätigen:** Über `POST /auth/phone/verification` und `POST /auth/phone/verification/confirm` bestätigen angemeldete Nutzer ihre Nummer per SMS über seven.io (`SEVEN_IO_API_KEY`, optional `SEVEN_IO_SENDER`). Ohne Schlüssel wird die SMS lokal nur protokolliert; in `PROD` antwortet das Backend mit `503`. Die sechsstelligen SMS-Codes gelten 10 Minuten und höchstens 3 Versuche und werden als HMAC-SHA256 für Nutzer und Zweck gespeichert.
   - **SMS begrenzen:** Jeder Versand wird getrennt vom Code in `auth."SmsSend"` festgehalten. Pro Nutzer und Zweck gilt eine Wartezeit von 60 Sekunden, zusätzlich höchstens 5 SMS pro Nutzer in den jeweils letzten 60 Minuten. Darüber hinaus antwortet das Backend mit `429` und `Retry-After`.
   - **Verfügbare Faktoren:** Es gibt kein gespeichertes Flag mehr (`is_2fa_enabled` ist entfernt). SMS steht zur Verfügung, wenn die Telefonnummer bestätigt ist, TOTP, wenn `totpSecret` gesetzt ist. SMS ist der Standard, TOTP die Alternative; zur Wiederherstellung erhält der Nutzer 10 einmal verwendbare Backup-Codes, die nur einmal angezeigt werden.
   - **Anmeldung und Passwort-Reset:** Bei vorhandenen Faktoren gibt der Login zunächst ein einmal verwendbares Challenge-JWT aus (5 Minuten, Audience `restaurant-app-2fa`); erst `POST /auth/login/2fa` stellt das Login-JWT aus. Dasselbe gilt für den Passwort-Reset.
   - **Weboberfläche:** `/anmeldung/` und `/passwort-zuruecksetzen/` enthalten den zweiten Schritt. Unter `/telefon-bestaetigen/` wird die Nummer bestätigt; `/sicherheit/` verwaltet die zweiten Faktoren und richtet TOTP über einen QR-Code (`qrcode.react`) oder einen Schlüssel zur manuellen Eingabe ein.
   - **Datenbank:** Die Migration `20270101120000_phone_verification_and_2fa` enthält die Änderungen. Der Fremdschlüssel `Reservation_userId_fkey` besteht nur in den SQL-Migrationen und nicht in `schema.prisma`, weil die Schemas `public` und `auth` mit unterschiedlichen Datenbanknutzern getrennt sind.

**Offene TODOs: Passwort-Reset und Backup-Codes (noch nicht umgesetzt):**

- [ ] **Häufigkeit von „Passwort vergessen“ begrenzen:** Festlegen und durchsetzen, wie oft ein Passwort-Reset pro Konto bzw. E-Mail-Adresse und pro Zeitfenster angefordert werden darf.
- [ ] **Reihenfolge beim Passwort-Reset ändern:** Der zweite Faktor soll bestätigt werden, bevor der Nutzer das neue Passwort wählt. Derzeit wird zuerst das neue Passwort eingegeben; es wird zwar erst nach erfolgreichem zweiten Faktor übernommen, die Reihenfolge ist aber verwirrend.
- [ ] **Backup-Codes nur bei nicht funktionierenden zweiten Faktor:** Backup-Codes sollen nur ausgegeben bzw. angeboten werden, wenn mindestens ein anderer zweiter Faktor (SMS oder TOTP) besteht, und nur angefordert werden, sobald kein 2FA mehr funktioniert. Derzeit können Backup-Codes jederzeit angefordert werden, auch wenn der Nutzer noch SMS oder TOTP nutzen kann.
- [ ] **Zweiten Faktor vor dem Versand einer Reset-E-Mail nutzen:** Sind TOTP, SMS oder Backup-Codes verfügbar, sollen diese genutzt werden, bevor eine E-Mail zum Zurücksetzen des Passworts verschickt wird.

**Offene Folgeaufgaben (TODOs):**

- **Passwort-Reset härten:** Rate-Limiting pro Adresse und Client (jede Anfrage verbraucht eine E-Mail des MailerSend-Kontingents), Laufzeitunterschied zwischen bekannten und unbekannten Adressen angleichen, nach einem Reset bestehende Login-JWTs widerrufen (derzeit bis zu einer Stunde gültig) und eine Benachrichtigung „Dein Passwort wurde geändert“ senden.
- **Registrierung wiederaufnehmen:** Ein nicht abgeschlossenes Konto kann weder erneut registriert noch zurückgesetzt werden; ein Resend-Flow für den Bestätigungslink fehlt weiterhin.

- **Defense in Depth im `AuthService`:** `listUsers()` und `updateUserRoles()` künftig zusätzlich zur Route-Middleware (`requireRole('ADMIN')` in `app.ts`) intern über einen übergebenen `AuthenticatedUser` gegen die `ADMIN`-Rolle absichern.
- **Mehrinstanzfähigkeit der Admin-Ersteinrichtung:** `AdminSetupStore` von In-Memory auf eine Datenbanktabelle (`token_hash`, `expires_at`) umstellen, damit mehrere App-Instanzen erkennen, ob bereits ein Setup-Token existiert, und ihn atomar verbrauchen können.
- **Admin-Rollen-Governance / Schutz vor Admin-Übernahme:** Klären und absichern, wie die Vergabe und der Entzug der `ADMIN`-Rolle über `PATCH /admin/users/:id/roles` begrenzt werden (z. B. `ADMIN`-Änderungen über die API sperren, `OWNER`-Rolle oder Vier-Augen-/Audit-Mechanismus), damit kein zweiter Admin andere Admins aussperren kann.

Jeder Schritt gilt erst als abgeschlossen, wenn seine passenden Unit-, Integrations- oder API-Tests bestehen.

### Voraussetzungen für den öffentlichen Betrieb

- Anmeldung für das Personal; Reservierungen mit Namen und E-Mail-Adressen der Gäste und die Tischverwaltung dürfen nicht öffentlich zugänglich sein.
- HTTPS wird erzwungen.
- Begrenzung der Anfragen pro Client (Rate-Limiting).
- Eine konfigurierbare öffentliche Adresse für die Links der API; derzeit wird der interne Hostname der Maschine verwendet.
