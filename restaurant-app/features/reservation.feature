# language: en
Feature: Reservations and available seats
  Reservations occupy tables for the configured seating duration.

  Scenario: A reservation occupies a regular table
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When another reservation for 2 people at 12:30 is requested
    Then the reservation is rejected because there are no seats available
    And the saved reservation count is 1

  Scenario: A regular table becomes available after it is occupied
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When another reservation for 4 people at 14:00 is requested
    Then the reservation is accepted
    And there are 2 saved reservations

  Scenario: Multiple groups can share a communal table
    Given there is a communal table for 4 people
    And a reservation for 2 people at 12:00
    When another reservation for 2 people at 12:30 is requested
    Then the reservation is accepted
    And there are 2 saved reservations
    And there is no space for one more person at 12:30

  Scenario: The group size exceeds the table capacity
    Given there is a regular table for 4 people
    When another reservation for 5 people at 12:00 is requested
    Then the reservation is rejected because there are no seats available
    And the saved reservation count is 0

  Scenario: A small group is assigned to the smaller table first
    Given there is a regular table for 4 people and one for 2 people
    And a reservation for 2 people at 12:00
    When another reservation for 4 people at 12:30 is requested
    Then the reservation is accepted
    And there are 2 saved reservations

  Scenario: Inactive tables are excluded from seating
    Given there is an inactive regular table for 4 people
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is rejected because there are no seats available
    And the saved reservation count is 0

  Scenario: Stored tables are considered for seating
    Given there is a regular table for 4 people with setup status "STORED"
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is accepted
    And there are 1 saved reservations

  Scenario: Unknown setup tables are considered for seating
    Given there is a regular table for 4 people with setup status "UNKNOWN"
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is accepted
    And there are 1 saved reservations

  Scenario: Broken tables are excluded from seating
    Given there is a regular table for 4 people with setup status "BROKEN"
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is rejected because there are no seats available
    And the saved reservation count is 0

  Scenario: Missing tables are excluded from seating
    Given there is a regular table for 4 people with setup status "MISSING"
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is rejected because there are no seats available
    And the saved reservation count is 0

  Scenario: Availability and booking are consistent for a broken table
    Given there is a regular table for 4 people with setup status "BROKEN"
    When availability is checked for 2 people at 12:00
    Then availability is false
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is rejected because there are no seats available

  Scenario: Availability and booking are consistent for a stored table
    Given there is a regular table for 4 people with setup status "STORED"
    When availability is checked for 2 people at 12:00
    Then availability is true
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is accepted

  Scenario: Availability and booking are consistent for an unknown table
    Given there is a regular table for 4 people with setup status "UNKNOWN"
    When availability is checked for 2 people at 12:00
    Then availability is true
    When another reservation for 2 people at 12:00 is requested
    Then the reservation is accepted

  Scenario: Large groups can be seated using table combinations
    Given there are 3 regular tables for 2 people
    When another reservation for 6 people at 12:00 is requested
    Then the reservation is accepted
    And there are 1 saved reservations

  Scenario: The calendar accounts for times that are already occupied
    Given there is a regular table for 4 people
    And a reservation for 4 people at 12:00
    When the calendar is requested for 2 people from 12:30 to 14:30
    Then the calendar contains the time 14:00
    And the calendar does not contain the time 12:30
    And the calendar does not contain the time 13:30
    And the calendar does not contain the time 14:30

  @database
  Scenario: A reservation is assigned to a regular table in the database
    Given an empty reservation database
    And the database contains a regular table for 4 people
    When a reservation named "First" for 2 guests at 12:00 is requested through the database
    Then the database reservation is accepted
    When a reservation named "Second" for 1 guest at 12:30 is requested through the database
    Then the database reservation is rejected because there are no seats available
    And the database contains 1 saved reservation
    And all accepted reservations are assigned to the same table in the database

  @database
  Scenario: Overlapping reservations are assigned to the same communal table in the database
    Given an empty reservation database
    And the database contains a communal table for 4 people
    When a reservation named "First" for 2 guests at 12:00 is requested through the database
    Then the database reservation is accepted
    When a reservation named "Second" for 2 guests at 12:30 is requested through the database
    Then the database reservation is accepted
    When a reservation named "Third" for 1 guest at 12:30 is requested through the database
    Then the database reservation is rejected because there are no seats available
    And the database contains 2 saved reservations
    And all accepted reservations are assigned to the same table in the database

  Scenario: Concurrent reservations prevent double booking
    Given there is a regular table for 4 people
    When two groups reserve the table at 12:00 at the same time
    Then exactly one reservation is accepted
