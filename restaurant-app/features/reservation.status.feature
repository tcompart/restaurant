# language: en
Feature: Reservation status
  A reservation is pending until it is confirmed. Pending, confirmed and seated reservations occupy their table;
  completed, cancelled and no-show reservations free it immediately.

  Scenario: A new reservation is pending
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    Then the reservation status is "PENDING"

  Scenario: A pending reservation is confirmed
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When the reservation passes through "CONFIRMED"
    Then the reservation status is "CONFIRMED"

  Scenario: A pending reservation occupies its table
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When availability is checked for 2 people at 12:00
    Then availability is false

  Scenario Outline: A reservation that no longer occupies its table frees it
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When the reservation passes through "<statuses>"
    And availability is checked for 4 people at 12:00
    Then availability is true

    Examples:
      | statuses                     |
      | CANCELLED                    |
      | CONFIRMED, CANCELLED         |
      | CONFIRMED, NO_SHOW           |
      | CONFIRMED, SEATED, COMPLETED |

  Scenario Outline: Invalid status changes are rejected
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When the reservation passes through "<statuses>"
    Then the status change is rejected
    And the reservation status is "<current>"

    Examples:
      | statuses                             | current   |
      | SEATED                               | PENDING   |
      | NO_SHOW                              | PENDING   |
      | CANCELLED, CONFIRMED                 | CANCELLED |
      | CONFIRMED, SEATED, CANCELLED         | SEATED    |
      | CONFIRMED, SEATED, COMPLETED, SEATED | COMPLETED |

  Scenario Outline: A seated reservation occupies its table only for the planned seating duration
    Given there is a regular table for 4 people
    And a reservation for 2 people at 12:00
    When the reservation passes through "CONFIRMED, SEATED"
    And availability is checked for 4 people at <time>
    Then availability is <available>

    Examples:
      | time  | available |
      | 13:30 | false     |
      | 13:40 | false     |
      | 13:41 | true      |
