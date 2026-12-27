# language: en
@database @floorPlan-API
Feature: Floor plan, zones and layouts through the API
  Staff manages restaurant zones and layouts with history through the HTTP API on PostgreSQL.
  The assembled floor plan can be read publicly.

  Scenario: The floor plan can be read without authentication
    When the floor plan is requested without authentication
    Then the floor plan API responds with status 200

  Scenario: An unknown layout id is rejected by the public floor plan
    When the floor plan is requested without authentication for layout "missing-layout"
    Then the floor plan API responds with status 404

  Scenario: Zones and layouts require authentication
    When the zones are requested without authentication
    Then the floor plan API responds with status 401
    When a zone is created without authentication
    Then the floor plan API responds with status 401
    When a zone is updated without authentication
    Then the floor plan API responds with status 401
    When the layouts are requested without authentication
    Then the floor plan API responds with status 401
    When a layout is requested by id without authentication
    Then the floor plan API responds with status 401
    When a layout is created without authentication
    Then the floor plan API responds with status 401
    When a layout is updated without authentication
    Then the floor plan API responds with status 401
    When layout placements are updated without authentication
    Then the floor plan API responds with status 401

  Scenario: A regular user cannot manage zones and layouts
    Given a regular user "Ben" exists for the floor plan API
    When "Ben" requests the zones
    Then the floor plan API responds with status 403
    When "Ben" attempts to create a zone "Innenraum" with width 800 cm and depth 600 cm
    Then the floor plan API responds with status 403
    When "Ben" requests the layouts
    Then the floor plan API responds with status 403
    When "Ben" requests the floor plan layout
    Then the floor plan API responds with status 200

  Scenario: Staff creates, updates, and reads a zone through the API
    Given a staff user "Clara" exists for the floor plan API
    When "Clara" creates a zone "Innenraum" with width 800 cm and depth 600 cm
    Then the floor plan layout contains zone "Innenraum" with width 800 cm, depth 600 cm, and active status true
    When "Clara" updates zone "Innenraum" with:
      | name   | Hauptraum   |
      | width  | 900         |
      | depth  | 650         |
      | active | true        |
      | reason | Erweiterung |
    Then the floor plan layout contains zone "Hauptraum" with width 900 cm, depth 650 cm, and active status true
    And the zone list contains "Hauptraum"

  Scenario: Staff deactivates and reactivates a zone
    Given a staff user "Clara" exists for the floor plan API
    When "Clara" creates a zone "Terrasse" with width 500 cm and depth 400 cm
    And "Clara" updates zone "Terrasse" with:
      | name   | Terrasse    |
      | width  | 500         |
      | depth  | 400         |
      | active | false       |
      | reason | Winterpause |
    Then the floor plan layout contains zone "Terrasse" with width 500 cm, depth 400 cm, and active status false
    When "Clara" updates zone "Terrasse" with:
      | name   | Terrasse    |
      | width  | 500         |
      | depth  | 400         |
      | active | true        |
      | reason | Saisonstart |
    Then the floor plan layout contains zone "Terrasse" with width 500 cm, depth 400 cm, and active status true

  Scenario: Invalid zone dimensions are rejected
    Given a staff user "Clara" exists for the floor plan API
    When "Clara" attempts to create a zone "Ungueltig" with width 0 cm and depth 400 cm
    Then the floor plan API rejects the request with status 400

  Scenario: Staff creates, reads, and updates a layout
    Given a staff user "Clara" exists for the floor plan API
    When "Clara" creates an active layout "Wochenende" starting at "2020-01-01T00:00:00.000Z"
    Then the layout list contains "Wochenende"
    And the layout "Wochenende" is active true
    When "Clara" updates layout "Wochenende" to name "Wochenende", active false with reason "Umbau"
    Then the layout "Wochenende" is active false

  Scenario: A later layout change can overwrite an earlier change
    Given a staff user "Clara" exists for the floor plan API
    When "Clara" creates an active layout "Wochenende" starting at "2020-01-01T00:00:00.000Z"
    Then a later update by "Clara" to layout "Wochenende" can overwrite an earlier one

  Scenario: Concurrent layout changes preserve a consistent history
    Given a staff user "Clara" exists for the floor plan API
    When "Clara" creates an active layout "Wochenende" starting at "2020-01-01T00:00:00.000Z"
    Then concurrent updates to layout "Wochenende" by "Clara" preserve a consistent history

  Scenario: Staff places and removes a table in a layout
    Given a staff user "Clara" exists for the floor plan API
    And a table "T1" exists for the floor plan API
    When "Clara" creates a zone "Innenraum" with width 800 cm and depth 600 cm
    And "Clara" creates an active layout "Wochenende" starting at "2020-01-01T00:00:00.000Z"
    And "Clara" places table "T1" in layout "Wochenende" with:
      | zone     | Innenraum |
      | x        | 100       |
      | y        | 150       |
      | rotation | 90        |
      | reason   | Stellen   |
    Then the public floor plan shows table "T1" with:
      | zone     | Innenraum |
      | x        | 100       |
      | y        | 150       |
      | rotation | 90        |
    And the public floor plan for layout "Wochenende" shows table "T1" with:
      | zone     | Innenraum |
      | x        | 100       |
      | y        | 150       |
      | rotation | 90        |
    And table "T1" is not among the unplaced tables of the public floor plan
    When "Clara" removes table "T1" from layout "Wochenende" with reason "Entfernen"
    Then table "T1" is among the unplaced tables of the public floor plan
    And the public floor plan shows no tables in zone "Innenraum"

  Scenario: Reject placements outside zone boundaries or overlapping another table
    Given a staff user "Clara" exists for the floor plan API
    And a table "T1" exists for the floor plan API
    And a table "T2" exists for the floor plan API
    When "Clara" creates a zone "Innenraum" with width 800 cm and depth 600 cm
    And "Clara" creates an active layout "Wochenende" starting at "2020-01-01T00:00:00.000Z"
    And "Clara" places table "T1" in layout "Wochenende" with:
      | zone     | Innenraum |
      | x        | 100       |
      | y        | 150       |
      | rotation | 0         |
      | reason   | Stellen   |
    When "Clara" attempts to place table "T2" in layout "Wochenende" with:
      | zone     | Innenraum |
      | x        | 750       |
      | y        | 150       |
      | rotation | 0         |
      | reason   | Stellen   |
    Then the floor plan API rejects the request with status 400
    And the public floor plan shows table "T1" with:
      | zone     | Innenraum |
      | x        | 100       |
      | y        | 150       |
      | rotation | 0         |
    And table "T2" is among the unplaced tables of the public floor plan
    When "Clara" attempts to place table "T2" in layout "Wochenende" with:
      | zone     | Innenraum |
      | x        | 140       |
      | y        | 150       |
      | rotation | 0         |
      | reason   | Stellen   |
    Then the floor plan API rejects the request with status 400
    And the public floor plan shows table "T1" with:
      | zone     | Innenraum |
      | x        | 100       |
      | y        | 150       |
      | rotation | 0         |
    And table "T2" is among the unplaced tables of the public floor plan
