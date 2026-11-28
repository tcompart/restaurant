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

  Scenario: The calendar accounts for times that are already occupied
    Given there is a regular table for 4 people
    And a reservation for 4 people at 12:00
    When the calendar is requested for 2 people from 12:30 to 14:30
    Then the calendar contains the time 14:00
    And the calendar does not contain the time 12:30
    And the calendar does not contain the time 13:30
    And the calendar does not contain the time 14:30

  @planned
  Scenario: Concurrent reservations prevent double booking
    Given there is a regular table for 4 people
    When two groups reserve the table at 12:00 at the same time
    Then exactly one reservation is accepted
