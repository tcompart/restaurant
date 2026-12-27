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

**Test database safety:** Database-backed tests delete data, including users,
reservations, tables, zones and layouts. Run them only against a dedicated
disposable database. Existing shell variables such as `DATABASE_URL`,
`AUTH_DATABASE_URL` and `RESERVATION_DATABASE_URL` take precedence over
`config/env.LOCAL`; verify all three targets before running database tests or
`npm run test:bdd:docker`.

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
| `NODE_ENV` | Optional locally; set to `PROD` in production | `PROD` selects database repositories and MailerSend. The check is case-insensitive. Other values, including `LOCAL` and `test`, use in-memory repositories by default. |
| `STORAGE_PROVIDER` | Optional outside `PROD` | Set to `postgres` to use database repositories locally; defaults to `memory`. `PROD` always uses PostgreSQL. |
| `PORT` | Optional | HTTP port; defaults to `3000`. |
| `AUTH_DATABASE_URL` | Required in `PROD` | PostgreSQL connection for the `auth_service` role, restricted to the `auth` schema. |
| `RESERVATION_DATABASE_URL` | Required in `PROD` | PostgreSQL connection for the `reservation_service` role. |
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
backend running while using the link.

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
`EMAIL_PROVIDER` and `VERIFICATION_PAGE_URL` apply only outside `PROD`. The
backend permits browser requests from `https://app.nicoco.de` in `PROD`.

**Rollout limitation:** If delivery fails, the message is lost, or the link
expires after 24 hours, the pending user remains in PostgreSQL and cannot
register again with the same email address. A resend/recovery flow is not yet
implemented; restarting the backend does not resolve this in production.
Do not treat registration as operationally complete until recovery is available.

When the storage provider is `memory`, reservations use a shared in-memory
repository: they are visible to subsequent requests in the same server
process but are lost when the server restarts. Each server process has its own
separate data.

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
      {"name": "Square", "shape": "square", "width": 80, "depth": 80, "height": 75, "minCapacity": 1, "maxCapacity": 2, "quantity": 6, "communityTable": false},
      {"name": "Rectangular", "shape": "rectangle", "width": 120, "depth": 80, "height": 75, "minCapacity": 1, "maxCapacity": 4, "quantity": 4, "communityTable": false},
      {"name": "Round", "shape": "round", "width": 100, "depth": 100, "height": 75, "minCapacity": 1, "maxCapacity": 8, "quantity": 2, "communityTable": false},
      {"name": "Unspecified", "shape": "unspecified", "width": 80, "depth": 80, "height": 75, "minCapacity": 1, "maxCapacity": 4, "quantity": 1, "communityTable": false}
    ]
  }
  ```

* Each entry requires non-empty `name` and `shape` strings, positive integer
  capacities with `minCapacity <= maxCapacity`, a positive integer `quantity`,
  and a boolean `communityTable`. A maximum of 100 tables can be configured.
  An invalid or missing file prevents startup. Shape and name are descriptive;
  capacity and the community flag determine seating. A normal table is
  exclusive to one party, while a community table can seat multiple parties up
  to its capacity. The configured minimum applies to each party.
* `width`, `depth`, and `height` are positive integer centimeters and may be
  set freely together; round tables require equal width and depth. If all three
  are omitted, defaults are round 100×100×75, square 80×80×75, rectangle
  120×80×75, and all other shapes 80×80×75 cm. Older `TABLE_CREATED` events
  without dimensions use the same defaults on replay. These are estimates:
  verify them against real inventory before production use. Editing the
  configuration does not update tables already imported into the event store;
  individual correction of legacy dimensions is not implemented yet.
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

The complete HTTP API contract (Discovery, Auth, Admin, Reservations, Tables,
Reservation Tasks, Zones, Layouts, and Floor Plan) is documented as an OpenAPI
3.1.0 specification in [`openapi/openapi.yaml`](openapi/openapi.yaml) and can
be validated with `npx @redocly/cli lint openapi/openapi.yaml`.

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

### Zones, layouts, and floor plan

* `GET/POST /zones` and `PATCH /zones/:zoneId` manage zones for `STAFF` and `ADMIN`.
* `GET/POST /layouts`, `GET/PATCH /layouts/:layoutId`, and
  `PATCH /layouts/:layoutId/placements` manage layouts and placements for
  `STAFF` and `ADMIN`. New layouts default to inactive; their validity period
  can currently only be set on creation. Writes use internal locking and stream
  version checks between the service's read and write; a detected concurrency
  conflict returns `409`. The API does
  not detect changes based on stale client views, so later updates can overwrite
  earlier ones. ETag/If-Match support is planned for a future iteration.
* `GET /floorplan` is currently public. It selects the active layout for the
  current time, or accepts `?layoutId=` to read a specific layout, including
  an inactive or future one. Placed entries include IDs, coordinates, names,
  shapes, dimensions, capacities and active status. The intended
  public access policy is still to be decided.
* Placement updates reject tables that do not lie completely inside their zone
  and tables that overlap another table in the same zone (`400`); tables may
  touch at their edges. The check uses the resulting state of the whole batch.
  This is an initial vertical slice: confirmed combinations are not yet implemented. Deactivation is not yet
  blocked by placements in the current layout.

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

On GitHub, the `build.yml` workflow runs for non-Markdown pushes to `main`,
pull requests targeting `main`, and manual dispatches. It runs unit, integration
and BDD tests against a local PostgreSQL database. A manual dispatch also runs
the database backup workflow before migrating and deploying to Fly.io; pushes
to `main` do not automatically deploy.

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
