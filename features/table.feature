# language: en
Feature: Managing tables
  The restaurant manages tables with a valid capacity.

  Scenario: Create a table with a valid capacity
    Given a table "Window" with minimum capacity 2 and maximum capacity 4 people
    When the table is saved
    Then the table is included in the table inventory with its capacity
    And the table has an ID

  Scenario Outline: Reject invalid tables
    Given a table "<name>" with minimum capacity <min> and maximum capacity <max> people
    When the table is saved
    Then the table is rejected with the error message "<error>"
    And the table inventory remains empty

    Examples:
      | name   | min | max | error                                                  |
      |        | 1   | 4   | Table name is required                                 |
      | Window | 0   | 4   | Table must have at least one seat                      |
      | Window | 4   | 2   | Table max capacity cannot be less than min capacity    |

  @planned
  Scenario: Deactivate a table with a future reservation
    Given an active table has a future reservation
    When table deactivation is prepared
    Then the affected reservation is shown for rescheduling
