# language: en
@database @password-reset-api
Feature: Password reset through the API
  A verified user who forgot the password requests a reset link by email and sets a new password.

  Background:
    Given a verified account for "anna@example.com" with password "Old-password-123"

  Scenario: A user resets a forgotten password with the emailed link
    When a password reset is requested for "anna@example.com"
    Then the reset request is accepted
    And a reset link is sent to "anna@example.com"
    When the new password "New-password-456" is set with the reset link
    Then the password is changed
    And "anna@example.com" can log in with "New-password-456"
    And "anna@example.com" cannot log in with "Old-password-123"

  Scenario: A reset link can be used only once
    When a password reset is requested for "anna@example.com"
    And the new password "New-password-456" is set with the reset link
    And the new password "Other-password-789" is set with the reset link
    Then the reset link is rejected with status 401
    And "anna@example.com" can log in with "New-password-456"

  Scenario: Only the newest reset link is valid
    When a password reset is requested for "anna@example.com"
    And a password reset is requested for "anna@example.com"
    And the new password "New-password-456" is set with the first reset link
    Then the reset link is rejected with status 401
    And "anna@example.com" can log in with "Old-password-123"

  Scenario: An unknown email address does not reveal whether an account exists
    When a password reset is requested for "nobody@example.com"
    Then the reset request is accepted
    And no reset link is sent
