# language: en
@database @phone-verification-api
Feature: Phone verification and two-factor authentication through the API
  A signed-in user can verify the phone number. A verified phone number or a confirmed
  authenticator app then acts as a second factor for login and password reset.

  Background:
    Given a signed-in account for "ben@example.com" with password "Old-password-123" and phone "+49 170 5550101"

  Scenario: A user verifies the phone number with an SMS code
    When the user requests a phone verification code
    Then a verification code is sent by SMS to "+491705550101"
    When the user confirms the phone number with the SMS code
    Then the phone number is confirmed
    And backup codes are returned once

  Scenario: A wrong phone verification code is rejected
    When the user requests a phone verification code
    And the user confirms the phone number with the code "000000"
    Then the phone confirmation is rejected with status 401

  Scenario: Login requires the SMS code once the phone number is verified
    Given the user has verified the phone number
    When the user logs in with "Old-password-123"
    Then the login requires a second factor with methods "sms,backup"
    When the user requests a login SMS code
    And the user completes the login with the SMS code
    Then the login returns a login token

  Scenario: A login challenge token cannot be used as a login token
    Given the user has verified the phone number
    When the user logs in with "Old-password-123"
    Then the challenge token is rejected as a login token

  Scenario: A backup code signs in once when the phone is unavailable
    Given the user has verified the phone number
    When the user logs in with "Old-password-123"
    And the user completes the login with method "backup" and a backup code
    Then the login returns a login token
    When the user logs in with "Old-password-123"
    And the user completes the login with method "backup" and the same backup code
    Then the second factor is rejected with status 401

  Scenario: Password reset requires the second factor without consuming the reset link
    Given the user has verified the phone number
    When the user requests a password reset for "ben@example.com"
    And the user sets the new password "New-password-456" with the reset link
    Then the password reset requires a second factor
    When the user requests a password reset SMS code
    And the new password "New-password-456" is confirmed with the reset SMS code
    Then the password reset is completed
    And logging in with "New-password-456" requires a second factor

  Scenario: The SMS resend cooldown still applies after the login code was used
    Given the user has verified the phone number
    When the user logs in with "Old-password-123"
    And the user requests a login SMS code
    And the user completes the login with the SMS code
    Then the login returns a login token
    When the user logs in with "Old-password-123"
    And the user requests a login SMS code again
    Then the SMS request is rejected with status 429 and a Retry-After header

  Scenario: The SMS resend cooldown still applies after too many wrong codes
    When the user requests a phone verification code
    And the user enters a wrong phone verification code 3 times
    And the user requests a phone verification code again
    Then the SMS request is rejected with status 429 and a Retry-After header
