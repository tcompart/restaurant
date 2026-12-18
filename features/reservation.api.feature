# language: en
@database @api
Feature: Reservation status through the API
  Status changes made through the HTTP API take effect on the PostgreSQL database.

  Scenario: A cancelled reservation frees the table for a new booking
    Given the database contains only a regular table for 4 people
    When Anna books a table for 2 people at 12:00 through the API
    And Ben books a table for 2 people at 12:30 through the API
    Then the booking of Ben is rejected
    When Anna cancels the reservation through the API
    And the calendar for 2 people from 12:00 to 13:00 is requested through the API
    Then the API calendar contains 12:30
    When Ben books a table for 2 people at 12:30 through the API
    Then the booking of Ben is accepted
    And the database shows the reservation of Anna as "CANCELLED"
    And the database shows the reservation of Ben as "PENDING"
    And Anna and Ben are assigned to the same table in the database

  Scenario: A cancelled reservation frees its seats on a communal table
    Given the database contains only a communal table for 4 people
    When Anna books a table for 2 people at 12:00 through the API
    And Ben books a table for 2 people at 12:00 through the API
    And Clara books a table for 2 people at 12:00 through the API
    Then the booking of Clara is rejected
    When Anna cancels the reservation through the API
    And Clara books a table for 2 people at 12:00 through the API
    Then the booking of Clara is accepted

  Scenario: Only one of two concurrent status changes is accepted
    Given the database contains only a regular table for 4 people
    When Anna books a table for 2 people at 12:00 through the API
    And the reservation of Anna is confirmed twice at the same time through the API
    Then exactly one of the status changes is accepted
