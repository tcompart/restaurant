# language: en
@database @admin-api
Feature: Admin setup and user management through the API
  Initial admin setup and role management take effect through the HTTP API on PostgreSQL.

  Scenario: Initial admin promotes a verified user to STAFF
    Given no admin exists in the auth database
    And a verified user "Anna" with email "anna@example.com" exists
    And a verified user "Ben" with email "ben@example.com" exists
    When "Anna" completes initial admin setup through the API
    And "Anna" lists verified users through the admin API
    Then the admin user list contains "Ben" with masked email "b***@example.com"
    When "Anna" assigns the "STAFF" role to "Ben" through the admin API
    Then "Ben" has the roles "USER, STAFF"

  Scenario: The last admin cannot remove their own ADMIN role
    Given no admin exists in the auth database
    And a verified user "Anna" with email "anna@example.com" exists
    When "Anna" completes initial admin setup through the API
    And "Anna" attempts to remove the "ADMIN" role from "Anna" through the admin API
    Then the admin API rejects the request with status 409

  Scenario: A regular user cannot access the admin user list
    Given no admin exists in the auth database
    And a verified user "Ben" with email "ben@example.com" exists
    When "Ben" lists verified users through the admin API
    Then the admin API rejects the request with status 403
