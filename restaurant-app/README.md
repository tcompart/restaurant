Restaurant [![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=tcompart_restaurant&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=tcompart_restaurant)
==========

## Development process

Run the following commands from `restaurant-app/`. The Fly.io configuration and
Docker build context are also in this directory; run `fly deploy --ha=false --no-public-ips` from here.

* `npm run dev` – local backend at `http://localhost:8080`, using in-memory
  repositories; it generates the Prisma client but needs no database or
  migration. Data is lost on restart.
  Browser access from `http://localhost:3000` is enabled only in `LOCAL`.
  Local registration uses Mailpit by default; start it as described below.
* `npm run build`
* `npm test`
* `npm run test:bdd` – executable Cucumber acceptance scenarios (also run in GitHub Actions).
* https://medium.com/rahasak/container-vulnerability-scan-with-syft-and-grype-f4ec9cd4d7f1

### Database migrations

Phone verification and two-factor authentication are added by the migration
`20270101120000_phone_verification_and_2fa` (`npm run db:deploy` applies migrations).
It drops the former `is_2fa_enabled` flag, because available factors are derived.

The foreign key `Reservation_userId_fkey` (`Reservation.userId` to `auth."User".id`)
exists only in the SQL migrations, not in `schema.prisma`, because the `public` and
`auth` schemas are separated and use different database users. Create new migrations
with `prisma migrate dev --create-only`, remove any proposed
`DROP CONSTRAINT "Reservation_userId_fkey"`, and only then apply the migration.

### Environment variables

The application does not include credentials in its Docker image. Set local
development values in the ignored `config/env.local.secrets` file (used by
`npm run dev`), or supply them through your IDE or shell.
Never commit secrets or use the example placeholders below as actual values.

Generate a fresh secret value with Node.js for each secret:

```sh
node -p "require('node:crypto').randomBytes(32).toString('base64url')"
```

Required by the authentication endpoints in every environment:

| Variable | Purpose |
|---|---|
| `AUTH_JWT_SECRET` | Signs login JWTs. Use an independently generated secret of at least 32 bytes. |
| `ACTIVE_KEY_ID` | Identifier of the active master key, for example `key1`. |
| `APP_MASTER_KEYS` | Comma-separated key ring in `keyId:base64urlKey` format. Each decoded key must contain at least 32 bytes; the active ID must be present. |

For example, generate two separate random values and configure:

```dotenv
AUTH_JWT_SECRET=<first-generated-value>
ACTIVE_KEY_ID=key1
APP_MASTER_KEYS=key1:<second-generated-value>
```

Keep old entries in `APP_MASTER_KEYS` during key rotation so existing encrypted
contact details and blind indexes remain readable/searchable. Treat the JWT
secret and all master keys as credentials. In `PROD`, configure them as
protected runtime secrets, such as Fly.io secrets, not in a checked-in file.

| Variable | Required when | Purpose |
|---|---|---|
| `NODE_ENV` | Optional locally; set to `PROD` in production | `PROD` selects database repositories and MailerSend. The check is case-insensitive. Other values, including `LOCAL` and `test`, select in-memory repositories. |
| `PORT` | Optional | HTTP port; defaults to `3000`. |
| `AUTH_DATABASE_URL` | Required in `PROD` | PostgreSQL connection for the `auth_service` role, restricted to the `auth` schema. |
| `RESERVATION_DATABASE_URL` | Required in `PROD` | PostgreSQL connection for the `reservation_service` role. |
| `SEVEN_IO_API_KEY` | Optional; required for SMS in `PROD` | API key for seven.io SMS delivery (phone verification and SMS second factor). |
| `SEVEN_IO_SENDER` | Optional | Sender name or number used for seven.io SMS. |
| `DATABASE_URL` | Deployment/migration environment | PostgreSQL admin connection used to apply migrations; it is not passed to the running application container. |

The local `config/env.LOCAL` already supplies database URLs, `NODE_ENV`, and
`PORT`; add the three authentication settings above to `config/env.local.secrets`
or your environment to use auth endpoints locally.

#### Local verification emails

Start the local Mailpit service separately:

```sh
docker compose up -d mailpit
```

Mailpit listens only on `127.0.0.1`: SMTP on port `1025` and its inbox at
http://localhost:8025. It captures messages locally and does not send them to
real recipients. `npm run dev` selects it by default without SMTP credentials;
the default verification page is `http://localhost:3000/verifizierung/`.
Set `VERIFICATION_PAGE_URL` if the frontend uses a different address. Keep the
backend running while using the link. Password reset emails link to
`http://localhost:3000/passwort-zuruecksetzen/` by default; set
`PASSWORD_RESET_PAGE_URL` to change it.

With Mailpit running, the SMTP registration integration test can be run with
`RUN_MAILPIT_INTEGRATION=true npm exec -- jest --runInBand --coverage=false src/auth/notifier/mailpit.test.it.ts`.
It creates a test message in the Mailpit inbox.

To explicitly use MailerSend's HTTP API instead, configure the following in
the ignored `config/env.local.secrets` (or your IDE/shell). `config/env.LOCAL`
is tracked, so do **not** put credentials there:

```dotenv
EMAIL_PROVIDER=mailersend
MAILERSEND_API_TOKEN=<your-mailersend-api-token>
VERIFICATION_PAGE_URL=http://localhost:3000/verifizierung/
PASSWORD_RESET_PAGE_URL=http://localhost:3000/passwort-zuruecksetzen/
```

MailerSend must authorize the sender domain and recipient; sandbox domains may
restrict recipients. Start the frontend separately on port 3000. Both providers
send a link with the token in its fragment and the token as text for manual
entry. A `201` means the selected provider accepted the message, not that it
was delivered to a real mailbox. The API does not return the token.

If delivery fails, the endpoint responds with `503`, but the pending user is
already stored. Resending is not implemented yet; for local testing, restart the
backend to clear the in-memory data before retrying. Do not restart between
receiving the email and completing registration: that also invalidates the token.

#### Production verification emails

In `PROD`, MailerSend is always used with sender name `Restaurant` and
verification page `https://app.nicoco.de/verifizierung/`. Set
`MAILERSEND_API_TOKEN` as a Fly.io runtime secret. Both local MailerSend
and production use the fixed sender address
`noreply@test-51ndgwveow5lzqx8.mlsender.net`; `MAILERSEND_FROM_EMAIL`
is ignored. The test domain is limited to 100 emails and two distinct
recipients. Moving to a verified domain requires changing this address.
Password reset emails link to `https://app.nicoco.de/passwort-zuruecksetzen/`
and count against the same limit.
`EMAIL_PROVIDER`, `VERIFICATION_PAGE_URL`, and `PASSWORD_RESET_PAGE_URL` apply only outside `PROD`. The
backend permits browser requests from `https://app.nicoco.de` in `PROD`.
CORS allows `GET`, `POST`, `PATCH`, `DELETE`, and `OPTIONS` for the permitted frontend
origin and exposes the `Retry-After` response header.

**Rollout limitation:** If delivery fails, the message is lost, or the link
expires after 24 hours, the pending user remains in PostgreSQL and cannot
register again with the same email address. A resend/recovery flow is not yet
implemented; restarting the backend does not resolve this in production.
Do not treat registration as operationally complete until recovery is available.

When `NODE_ENV` is not `PROD`, reservations use a shared in-memory repository:
they are visible to subsequent requests in the same server process but are lost
when the server restarts. Each server process has its own separate data.

## Table inventory

* Each installation serves one restaurant. On the first start with an empty
  table history, the inventory is imported from `config/tables.json`, or from
  the file named by the `TABLE_CONFIG_FILE` environment variable (relative paths
  are resolved from the working directory). From then on the table history in
  the database is the single source of truth; later changes to the file have no
  effect on an existing inventory.
* The supplied default contains a single 10-seat table. Replace it with any mix
  of table types before the first start, for example:

  ```json
  {
    "tableTypes": [
      {"name": "Two-seater", "shape": "square", "minCapacity": 1, "maxCapacity": 2, "quantity": 6, "communityTable": false},
      {"name": "Four-seater", "shape": "square", "minCapacity": 1, "maxCapacity": 4, "quantity": 4, "communityTable": false},
      {"name": "Round table", "shape": "round", "minCapacity": 1, "maxCapacity": 8, "quantity": 2, "communityTable": false},
      {"name": "Large round table", "shape": "round", "minCapacity": 1, "maxCapacity": 12, "quantity": 1, "communityTable": false}
    ]
  }
  ```

* Each entry requires non-empty `name` and `shape` strings, positive integer
  capacities with `minCapacity <= maxCapacity`, a positive integer `quantity`,
  and a boolean `communityTable`. A maximum of 10,000 tables can be configured.
  An invalid or missing file prevents startup. Shape and name are descriptive;
  capacity and the community flag determine seating. A normal table is
  exclusive to one party, while a community table can seat multiple parties up
  to its capacity. The configured minimum applies to each party.
* For Docker, mount a configuration file into the container and set
  `TABLE_CONFIG_FILE` to its container path before the first start.
* Every reservation is stored with its assigned tables, preferring the smallest
  suitable table. Larger parties are seated at several free tables; until the
  room plan defines which tables can be combined, any free tables are combined
  and their capacities are added up. Bookings lock the involved tables, so
  concurrent bookings with overlapping times cannot double-book a table.
  Time-dependent minimums are not implemented yet.
* Shape and capacities of a table are fixed once it is created. A table with
  future reservations can neither be deactivated nor switched between standard
  and community table.
* Setup status affects seatability for both availability checks and bookings:
  `SET_UP`, `STORED`, and `UNKNOWN` are seatable; `BROKEN` and `MISSING` are
  excluded. `STORED` and `UNKNOWN` are treated as operationally clarifying
  states and should be updated with a non-empty `reason` when changed.

## Reservation availability

* `GET /reservations/availability?at=2026-11-20T12%3A00%3A00.000Z&quantity=4`
  checks whether a party can be seated without creating a reservation.
  `at` must be a date/time string and `quantity` a positive integer.
* A successful check returns `{"available":true}` or `{"available":false}`.
  Invalid request data returns `400 Bad request.`
* `GET /reservations/calendar?from=2026-11-25T12%3A00%3A00.000Z&to=2026-11-25T14%3A00%3A00.000Z&quantity=4`
  returns `{"available":[...]}` with available ISO date/time slots in the
  interval from `from` (inclusive) to `to` (exclusive). `quantity` must be a
  positive integer.

## HTTP API overview

* Base URLs in this project are relative to the running server, for example
  `http://localhost:8080` when started with `npm run dev`.
* Unless otherwise stated, successful responses return JSON and failed
  validation requests return `400 Bad request.`.

### API conventions (project standard)

* Method semantics:
  * `GET` is read-only and has no side effects.
  * `POST` creates new resources or executes explicit commands.
  * `PUT` replaces a complete known resource (idempotent).
  * `PATCH` changes selected fields on an existing resource.
  * `DELETE` removes resources.
* Status codes:
  * `200 OK` for successful read/update operations.
  * `201 Created` for successful resource creation.
  * `400 Bad Request` for invalid input.
  * `404 Not Found` when a resource does not exist.
  * `409 Conflict` for business conflicts.
  * `422 Unprocessable Entity` for semantically invalid state.
* Decision checklist for new endpoints:
  * Read without side effects -> `GET`
  * New resource in a collection -> `POST`
  * Full replacement of a known resource -> `PUT`
  * Partial update of selected fields -> `PATCH`
  * Expected status codes must be visible in tests and documentation.

### Entry point

* `GET /`
  * Lists all endpoints as links with `rel` and `href`, e.g.
    `{"rel":"urn:reservation","href":"http://<host>:8080/reservations/{id}"}`.
  * Path parameters are written as URI templates (`{id}`, `{tableId}`, `{taskId}`).

### Authentication endpoints

* `POST /auth/register`
  * Requires `name` and `email`. It creates an unverified `USER` without a
    password or phone number; request-provided roles are ignored.
  * Success: `201` with a public pending-user profile. The verification token
    is sent by email and is not included in the response. Registration returns
    `503` when delivery is not configured or fails.
  * Duplicate email addresses return `409`; invalid input returns `400`.
* `POST /auth/verify`
  * Completes registration using `verificationToken`, `phone`, and `password`.
    The token is single-use and expires after 24 hours.
  * The phone number is validated with `libphonenumber-js` and stored in E.164
    format (for example `0170 1234567` becomes `+491701234567`). Numbers without
    a country code are interpreted as German (`DE`). Invalid numbers return `400`;
    a number already used by another account returns `409`.
  * Success: `200` with a one-hour JWT and the public user profile. The account
    is verified and signed in immediately; phone verification is not implied.
  * Invalid or expired tokens return `401`; invalid input returns `400`.
* `POST /auth/login`
  * Requires `email` and `password`.
  * Only verified accounts can sign in. Without a second factor, success is `200`
    with a signed HS256 JWT and the public user profile. Invalid credentials
    return `401`.
  * When the account has a verified phone number or confirmed TOTP, a correct
    password returns `200` with `{twoFactorRequired: true, challengeToken, methods}`
    instead of a login token. `methods` lists the available factors, SMS first,
    for example `["sms", "totp", "backup"]`. The challenge token is a single-use
    HS256 JWT with audience `restaurant-app-2fa`, valid for five minutes, and is
    not accepted as a login token. Reaching five open login challenges means further requests return `429`
    with `Retry-After`.
* `GET /auth/verify`
  * Requires `Authorization: Bearer <token>`.
  * Success: `200` with the current public user profile. Missing, invalid, or
    expired tokens return `401`.
  * This verifies the login JWT; it does not verify ownership of the email
    address or phone number. Logout and early token revocation are not implemented.
* `POST /auth/password-reset`
  * Requires `email`. If a verified account exists, a reset link with a
    single-use token is sent by email; it expires after one hour. A new request
    invalidates earlier links.
  * Success: `202` with the same message whether or not an account exists, so
    the response does not reveal registered addresses. Failed delivery is only
    logged for the same reason. Returns `503` when delivery is not configured;
    invalid input returns `400`.
* `POST /auth/password-reset/confirm`
  * Requires `resetToken` and `password` (1 to 128 characters) and replaces the
    password.
  * When the account has a second factor, a valid reset link returns `200` with
    `{twoFactorRequired: true, challengeToken, methods}` and does not consume the
    reset link or change the password. Complete the reset with
    `POST /auth/password-reset/confirm/2fa`.
  * Success: `204`; the user then signs in with the new password. Invalid,
    used, or expired tokens return `401`; invalid input returns `400`.
  * Login JWTs issued before the reset stay valid until they expire (at most
    one hour), since token revocation is not implemented.
* `POST /auth/phone/verification` (requires `Authorization: Bearer <login token>`)
  * Optional step. Sends a six-digit code by SMS to the phone number of the signed-in user.
    The code is valid for 10 minutes. A new code can be requested after 60 seconds.
  * Success: `202`. If the phone number is already verified, nothing is sent and
    the response is still `202`. Within the 60-second cooldown: `429`. When SMS
    delivery is not configured or fails: `503`. Missing login token: `401`.
* `POST /auth/phone/verification/confirm` (requires login token)
  * Requires `code` (six digits). On success the phone number counts as verified,
    which makes SMS available as a second factor.
  * Success: `200` with `{user, phoneVerified: true}`. When backup codes are
    created for the first time, the response also contains `backupCodes`
    (10 codes), which are shown only once. Wrong, expired, or already used codes
    return `401`; after three wrong attempts the code is discarded. Missing
    `code` returns `400`.
* `GET /auth/2fa` (requires login token)
  * Success: `200` with `{phoneVerified, totpEnabled, smsEnabled, twoFactorEnabled, backupCodesRemaining}`.
    `smsEnabled` is true when the user has a verified phone number; `totpEnabled`
    is true when a TOTP secret has been confirmed; `twoFactorEnabled` is true
    when at least one of them is true.
* `POST /auth/2fa/totp/setup` (requires login token)
  * Creates a pending TOTP secret. Success: `200` with `{secret, otpauthUri}`;
    `secret` is the Base32 secret for manual entry and `otpauthUri` can be shown
    as a QR code. TOTP is not active until it is confirmed. Returns `400` when
    TOTP is already enabled.
* `POST /auth/2fa/totp/confirm` (requires login token)
  * Requires `code` from the authenticator app. Success: `200` with
    `{backupCodes}` when backup codes are created, otherwise `{}`. A wrong code
    returns `401`; no pending setup or missing `code` returns `400`.
* `POST /auth/2fa/sms/code` (requires login token)
  * Sends an SMS code that can be used as the current factor when disabling TOTP
    or regenerating backup codes. Success: `202`; cooldown `429`; SMS unavailable `503`;
    SMS not available as a factor `400`.
* `DELETE /auth/2fa` (requires login token)
  * Requires `password` and `code`, and optionally `method` (`sms`, `totp`, or
    `backup`; default `sms` when SMS is available, otherwise `totp`).
  * Removes the TOTP secret and all backup codes. Success: `204`. A verified
    phone number stays verified, so SMS remains a second factor. Wrong password
    or code returns `401`.
* `POST /auth/2fa/backup-codes` (requires login token)
  * Same body as `DELETE /auth/2fa`. Replaces all backup codes. Success: `200`
    with `{backupCodes}` (10 new codes, shown once).
* `POST /auth/login/2fa/sms`
  * Requires `challengeToken`. Sends a login code by SMS. Success: `202`;
    cooldown `429`; invalid or expired challenge `401`; SMS unavailable `503`.
* `POST /auth/login/2fa`
  * Requires `challengeToken` and `code`; `method` is optional and defaults to
    `sms` when SMS is available, otherwise `totp`. Success: `200` with the login
    token and the public user profile. Wrong code: `401`; after five failed
    attempts the challenge is invalid. A backup code can be used once.
* `POST /auth/password-reset/2fa/sms`
  * Requires `challengeToken` and `resetToken`. Sends an SMS code. Success: `202`.
* `POST /auth/password-reset/confirm/2fa`
  * Requires `challengeToken`, `resetToken`, `password`, and `code`; `method` is
    optional as for login. Success: `204`. Invalid challenge, reset link, or a
    challenge that belongs to another reset link returns `401`.

Two-factor authentication is optional and is not enforced for `STAFF` or `ADMIN`.
SMS is sent through seven.io when `SEVEN_IO_API_KEY` is set (optional sender in
`SEVEN_IO_SENDER`). Without a key, `PROD` answers SMS requests with `503`, while
local development logs the SMS text to the console.

Available second factors are derived from the account; there is no stored 2FA flag.
SMS is available when the phone number is verified, and TOTP when `totpSecret` is
set. SMS is the default and TOTP the alternative. Ten single-use backup codes serve
as recovery and are shown only once.

* All SMS codes (phone verification, login, and password reset) have six digits,
  expire after 10 minutes, and are discarded after three wrong attempts. They are
  stored as an HMAC-SHA256 bound to the user and the purpose. A new code replaces
  the previous code for the same purpose.
* Every SMS send is recorded separately from its code in `auth."SmsSend"`
  (or in memory when using the in-memory repositories), so limits remain in effect after a code is used
  or discarded. A user can request one SMS per 60 seconds and purpose, and at most
  five SMS across all purposes within a rolling hour. Exceeding either limit returns
  `429` with a `Retry-After` header in seconds.
* The frontend uses `/telefon-bestaetigen/` for phone verification and
  `/sicherheit/` for TOTP setup. TOTP setup shows a QR code generated in the browser
  with `qrcode.react`, together with the key for manual entry.

### Reservation endpoints

* `POST /reservations`
  * Creates a reservation.
  * Example body:
    ```json
    {
      "at": "2030-01-15T12:00:00.000Z",
      "email": "guest@example.com",
      "name": "Guest",
      "quantity": 2
    }
    ```
  * Success: `201` with `{"msg":"Reservation accepted.","id":"...","status":"PENDING"}`.
* `GET /reservations/availability?at=...&quantity=...`
  * Checks if a party can be seated for `at`.
  * Uses query parameters `at` and `quantity`.
  * Success: `200` with `{"available":true}` or `{"available":false}`.
* `GET /reservations/calendar?from=...&to=...&quantity=...`
  * Returns seatable slots as ISO timestamps.
  * Success: `200` with `{"available":["2030-01-15T12:00:00.000Z", ...]}`.
* `GET /reservations`
  * Returns the reservations that occupy a table (`PENDING`, `CONFIRMED`,
    `SEATED`); completed, cancelled and no-show reservations are not listed.
  * Success: `200` with `{"reservations":[...]}`.
* `GET /reservations/:id`
  * Returns one reservation including its `status` and assigned `tables`.
  * Success: `200` with `{"reservation":{...}}`; unknown id: `404`.
* `PATCH /reservations/:id/status`
  * Changes the status of a reservation. Body: `{"status":"CONFIRMED"}`.
  * Success: `200` with `{"reservation":{...}}`. Missing or unknown status:
    `400`; unknown id: `404`; a change that is not allowed or a concurrent
    change of the same reservation: `409`.

### Reservation status

* A new reservation is `PENDING` until it is confirmed.
* Allowed changes:
  * `PENDING` -> `CONFIRMED` or `CANCELLED`
  * `CONFIRMED` -> `SEATED`, `CANCELLED` or `NO_SHOW`
  * `SEATED` -> `COMPLETED`
* `PENDING`, `CONFIRMED` and `SEATED` reservations occupy their tables for the
  planned seating duration. `COMPLETED`, `CANCELLED` and `NO_SHOW` free them
  immediately, without a cleaning buffer. The occupancy includes the end of the
  seating duration: a table reserved at 12:00 for 100 minutes is still occupied
  at 13:40 and free only after that. Availability, calendar, booking,
  table deactivation and task guards only consider occupying reservations.
* A `SEATED` reservation does not extend the occupancy: after the planned
  seating duration its table counts as free, even if the guests are still
  there. Live occupancy follows with the dashboard.

### Table endpoints

* `GET /tables`
  * Lists current table inventory.
  * Success: `200` with `{"tables":[...]}`.
* `PATCH /tables/:tableId/status`
  * Updates table display name, active flag, optional setup status and the
    optional switch between standard and community table.
  * Required body fields: `name`, `isActive`, `reason`.
  * Optional body fields: `tableStatus`, `communityTable` (boolean).
  * Example body:
    ```json
    {
      "name": "Window 1",
      "isActive": true,
      "tableStatus": "SET_UP",
      "reason": "Prepared by service team"
    }
    ```
  * Success: `200` with `{"table":{...}}`.
  * `409` when deactivation or the community switch is blocked by future or
    still running reservations, or when the table was changed concurrently (retry).

### Reservation task endpoints

* Tasks are generated automatically by the reservation flow (system-created),
  not manually via public API.
* `GET /tables/tasks?status=OPEN|DONE&from=...&to=...`
  * Lists reservation tasks, optionally filtered by status and due date range.
  * Success: `200` with `{"tasks":[...]}`.
* `PATCH /tables/tasks/:taskId/complete`
  * Marks one task as completed.
  * Success: `200` with `{"task":{...}}`.

### Task completion guards

* `CLARIFY_TABLE_STATUS` tasks can only be completed when referenced tables are
  no longer `UNKNOWN`.
* `PREPARE_TABLE` tasks can only be completed when referenced tables are
  `SET_UP`.
* `PREPARE_COMBINATION` tasks can only be completed when all referenced tables
  are `SET_UP` and not occupied by another reservation.
* If a guard is violated, the task remains open and the request is rejected.

## CI/CD (GitHub Actions)

On GitHub, the `build.yml` workflow runs on every push and pull request. It builds the Docker image with the required secrets, runs unit tests and BDD scenarios, and deploys to Fly.io if the branch is `main`. The workflow uses a local PostgreSQL database for testing and migration deployment.

The deployment pipeline runs `prisma generate` and `prisma migrate deploy` before starting the app. The container never gets the admin URL; role passwords are set by the CI deploy job (`scripts/set-role-passwords.cjs`).

### Needed secrets for deployment

* `FLY_API_TOKEN` – Fly.io API token for the deployment user.
* `AUTH_DATABASE_URL` – connection string for the `auth_service` role.
* `RESERVATION_DATABASE_URL` – connection string for the `reservation_service` role.
* `DATABASE_URL` – connection string for the `postgres` admin role (used only for migrations).

### Needed secrets for fly.io runtime
* `AUTH_DATABASE_URL` – connection string for the `auth_service` role.
* `RESERVATION_DATABASE_URL` – connection string for the `reservation_service` role.
* `AUTH_JWT_SECRET` – independently generated value of at least 32 bytes for signing JWTs.
* `ACTIVE_KEY_ID` – identifier of the active application master key.
* `APP_MASTER_KEYS` – protected key ring containing the active key and any retained keys needed to read existing data.
* `MAILERSEND_API_TOKEN` – MailerSend API token with permission to send from the configured domain.
* `SEVEN_IO_API_KEY` – seven.io API key for SMS delivery (for local development, this can be omitted; in production, it is required for phone verification and SMS second factor).
