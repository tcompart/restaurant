Restaurant [![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=tcompart_restaurant&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=tcompart_restaurant)
==========

## Development process

* `npm run build`
* `npm test`
* `npm run test:bdd` – executable Cucumber acceptance scenarios (also run in GitHub Actions).
* https://medium.com/rahasak/container-vulnerability-scan-with-syft-and-grype-f4ec9cd4d7f1

The Docker image does not contain production credentials. Supply `DATABASE_URL`
and `PORT` through the deployment environment or a protected runtime env file.

When `NODE_ENV` is not `PROD`, reservations use a shared in-memory repository:
they are visible to subsequent requests in the same server process but are lost
when the server restarts. Each server process has its own separate data.

## Table inventory

* Each installation serves one restaurant. Its table inventory is read once at
  startup from `config/tables.json`, or from the file named by the
  `TABLE_CONFIG_FILE` environment variable (relative paths are resolved from the
  working directory). Restart the server after changing the file.
* The supplied default retains the previous single 10-seat table. Replace it
  with any mix of table types, for example:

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
  `TABLE_CONFIG_FILE` to its container path. The file is not stored in the
  reservations database and changing the image's bundled file is not durable.
* Existing reservations are not assigned to a persistent table. They are
  reallocated against the current inventory, preferring the smallest suitable
  table. Check future reservations before reducing capacities or quantities;
  an incompatible inventory can cause availability checks to fail. Table
  combinations, time-dependent minimums, and concurrency-safe booking are not
  implemented yet.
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
  * Success: `201` with `{"msg":"Reservation accepted."}`.
* `GET /reservations/availability?at=...&quantity=...`
  * Checks if a party can be seated for `at`.
  * Uses query parameters `at` and `quantity`.
  * Success: `200` with `{"available":true}` or `{"available":false}`.
* `GET /reservations/calendar?from=...&to=...&quantity=...`
  * Returns seatable slots as ISO timestamps.
  * Success: `200` with `{"available":["2030-01-15T12:00:00.000Z", ...]}`.
* `GET /reservations`
  * Returns existing reservations.
  * Success: `200` with `{"reservations":[...]}`.

### Table endpoints

* `GET /tables`
  * Lists current table inventory.
  * Success: `200` with `{"tables":[...]}`.
* `PATCH /tables/:tableId/status`
  * Updates table display name, active flag, and optional setup status.
  * Required body fields: `name`, `isActive`, `reason`.
  * Optional body field: `tableStatus`.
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
* If a guard is violated, the task remains open and the request is rejected.

