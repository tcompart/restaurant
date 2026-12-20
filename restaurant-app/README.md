Restaurant [![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=tcompart_restaurant&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=tcompart_restaurant)
==========

## Development process

Run the following commands from `restaurant-app/`. The Fly.io configuration and
Docker build context are also in this directory; run `fly deploy --ha=false --no-public-ips` from here.

* `npm run build`
* `npm test`
* `npm run test:bdd` – executable Cucumber acceptance scenarios (also run in GitHub Actions).
* https://medium.com/rahasak/container-vulnerability-scan-with-syft-and-grype-f4ec9cd4d7f1

### Environment variables

The application does not include credentials in its Docker image. Set local
development values in the protected `config/env.LOCAL` file (used by the
project's local startup scripts), or supply them through your IDE or shell.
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
| `NODE_ENV` | Optional locally; set to `PROD` in production | `PROD` selects database repositories and disables returning the email verification token. The check is case-insensitive. Other values, including `LOCAL` and `test`, select in-memory repositories. |
| `PORT` | Optional | HTTP port; defaults to `3000`. |
| `AUTH_DATABASE_URL` | Required in `PROD` | PostgreSQL connection for the `auth_service` role, restricted to the `auth` schema. |
| `RESERVATION_DATABASE_URL` | Required in `PROD` | PostgreSQL connection for the `reservation_service` role. |
| `DATABASE_URL` | Deployment/migration environment | PostgreSQL admin connection used to apply migrations; it is not passed to the running application container. |

The local `config/env.LOCAL` already supplies database URLs, `NODE_ENV`, and
`PORT`; add the three authentication settings above to use auth endpoints
locally. A production email-delivery provider is not configured yet, so
`POST /auth/register` intentionally returns `503` in `PROD` until email
verification can actually be delivered.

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
  `http://localhost:3000` in local development.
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
    `{"rel":"urn:reservation","href":"http://<host>:3000/reservations/{id}"}`.
  * Path parameters are written as URI templates (`{id}`, `{tableId}`, `{taskId}`).

### Authentication endpoints

* `POST /auth/register`
  * Requires `name` and `email`. It creates an unverified `USER` without a
    password or phone number; request-provided roles are ignored.
  * Success: `201` with a public pending-user profile and a one-time email
    verification token. The token is returned only outside `PROD` until an email
    delivery provider is configured; registration returns `503` in `PROD`.
  * Duplicate email addresses return `409`; invalid input returns `400`.
* `POST /auth/verify`
  * Completes registration using `verificationToken`, `phone`, and `password`.
    The token is single-use and expires after 24 hours.
  * Success: `200` with a one-hour JWT and the public user profile. The account
    is verified and signed in immediately; phone verification is not implied.
  * Invalid or expired tokens return `401`; invalid input returns `400`.
* `POST /auth/login`
  * Requires `email` and `password`.
  * Only verified accounts can sign in. Success: `200` with a signed HS256 JWT
    and the public user profile. Invalid credentials return `401`.
* `GET /auth/verify`
  * Requires `Authorization: Bearer <token>`.
  * Success: `200` with the current public user profile. Missing, invalid, or
    expired tokens return `401`.
  * This verifies the login JWT; it does not verify ownership of the email
    address or phone number. Logout and early token revocation are not implemented.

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
