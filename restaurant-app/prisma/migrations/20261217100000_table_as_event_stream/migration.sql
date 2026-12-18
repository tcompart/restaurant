-- Turns the TableHistory event stream into the single source of truth for tables.
--
-- Starting point (20261211154900_add_table_history): events TABLE_STATUS_INITIALIZED (empty payload),
-- TABLE_ACTIVATED, TABLE_DEACTIVATED, TABLE_SETUP_STATUS_CHANGED with a mandatory "reasonCode";
-- the business state of a table lives in the columns of "Table".
--
-- Result: every table has a complete stream that starts with TABLE_CREATED (version 1, full initial
-- state) and whose replay yields exactly the current state of the "Table" row. Afterwards "Table" only
-- keeps the id as identity anchor for foreign keys.

BEGIN;

-- 1. Free-text reason instead of the reason code enum (the code is kept as text).
ALTER TABLE "TableHistory" ADD COLUMN "reason" VARCHAR(255);
UPDATE "TableHistory" SET "reason" = "reasonCode"::text;
ALTER TABLE "TableHistory" DROP COLUMN "reasonCode";
DROP TYPE "TableHistoryReasonCode";

-- 2. Order of every existing stream.
CREATE TEMPORARY TABLE "_migration_ordered" AS
SELECT h."id",
       h."tableId",
       h."eventType"::text AS "eventType",
       h."payload",
       row_number() OVER (PARTITION BY h."tableId" ORDER BY h."version", h."createdAt", h."id") AS "position"
FROM "TableHistory" h;

-- 3. Reconstruct the initial status of every table:
--    a) explicit values of a leading TABLE_STATUS_INITIALIZED (if its payload carries them),
--    b) otherwise the state before the first later change (e.g. a first DEACTIVATED means it was active),
--    c) otherwise the current state, because nothing has changed it since.
CREATE TEMPORARY TABLE "_migration_initial" AS
SELECT t."id" AS "tableId",
       COALESCE(
           (SELECT (o."payload" ->> 'isActive')::boolean
            FROM "_migration_ordered" o
            WHERE o."tableId" = t."id" AND o."position" = 1
              AND o."eventType" = 'TABLE_STATUS_INITIALIZED'
              AND jsonb_typeof(o."payload" -> 'isActive') = 'boolean'),
           (SELECT o."eventType" = 'TABLE_DEACTIVATED'
            FROM "_migration_ordered" o
            WHERE o."tableId" = t."id" AND o."eventType" IN ('TABLE_ACTIVATED', 'TABLE_DEACTIVATED')
            ORDER BY o."position"
            LIMIT 1),
           t."isActive"
       ) AS "isActive",
       COALESCE(
           (SELECT s.value
            FROM "_migration_ordered" o,
                 LATERAL (SELECT o."payload" ->> 'setupStatus' AS value) s
            WHERE o."tableId" = t."id" AND o."position" = 1
              AND o."eventType" = 'TABLE_STATUS_INITIALIZED'
              AND s.value = ANY (enum_range(NULL::"TableSetupStatus")::text[])),
           (SELECT CASE WHEN s.value = ANY (enum_range(NULL::"TableSetupStatus")::text[]) THEN s.value END
            FROM "_migration_ordered" o,
                 LATERAL (SELECT COALESCE(o."payload" ->> 'oldSetupStatus', o."payload" ->> 'from') AS value) s
            WHERE o."tableId" = t."id" AND o."eventType" = 'TABLE_SETUP_STATUS_CHANGED'
            ORDER BY o."position"
            LIMIT 1),
           t."setupStatus"::text
       ) AS "setupStatus"
FROM "Table" t;

-- 4. A TABLE_STATUS_INITIALIZED that does not open its stream carries no state (the former code wrote it
--    with an empty payload). It is removed; step 9 reconciles the final state with the "Table" row.
DELETE FROM "TableHistory" h
USING "_migration_ordered" o
WHERE h."id" = o."id" AND o."eventType" = 'TABLE_STATUS_INITIALIZED' AND o."position" > 1;

-- 5. New event types. A leading TABLE_STATUS_INITIALIZED becomes the TABLE_CREATED of its stream.
CREATE TYPE "TableHistoryEvent_new" AS ENUM ('TABLE_CREATED', 'TABLE_ACTIVATED', 'TABLE_DEACTIVATED', 'TABLE_SETUP_STATUS_CHANGED', 'TABLE_STATE_CHANGED', 'TABLE_NAME_CHANGED');
ALTER TABLE "TableHistory"
    ALTER COLUMN "eventType" TYPE "TableHistoryEvent_new"
    USING (CASE "eventType"::text
               WHEN 'TABLE_STATUS_INITIALIZED' THEN 'TABLE_CREATED'
               ELSE "eventType"::text
           END)::"TableHistoryEvent_new";
DROP TYPE "TableHistoryEvent";
ALTER TYPE "TableHistoryEvent_new" RENAME TO "TableHistoryEvent";

-- 6. Every table without TABLE_CREATED gets one, placed before its existing events.
INSERT INTO "TableHistory" ("id", "eventType", "tableId", "version", "createdAt", "createdBy", "occurredAt", "reason", "payload")
SELECT gen_random_uuid()::text,
       'TABLE_CREATED',
       t."id",
       COALESCE((SELECT min(h."version") FROM "TableHistory" h WHERE h."tableId" = t."id") - 1, 1),
       CURRENT_TIMESTAMP,
       'migration',
       COALESCE((SELECT min(h."occurredAt") FROM "TableHistory" h WHERE h."tableId" = t."id"), CURRENT_TIMESTAMP),
       'Initial state reconstructed during migration',
       '{}'::jsonb
FROM "Table" t
WHERE NOT EXISTS (SELECT 1 FROM "TableHistory" h WHERE h."tableId" = t."id" AND h."eventType" = 'TABLE_CREATED');

-- 7. Payloads in the current format: TABLE_CREATED carries the complete initial state,
--    setup changes use oldSetupStatus/newSetupStatus (also accepting the early from/to notation).
UPDATE "TableHistory" h
SET "payload" = jsonb_build_object(
        'name', t."name",
        'shape', t."shape",
        'minCapacity', t."minCapacity",
        'maxCapacity', t."maxCapacity",
        'communityTable', t."communityTable",
        'isActive', i."isActive",
        'setupStatus', i."setupStatus"
    )
FROM "Table" t
JOIN "_migration_initial" i ON i."tableId" = t."id"
WHERE h."tableId" = t."id" AND h."eventType" = 'TABLE_CREATED';

UPDATE "TableHistory"
SET "payload" = ("payload" - 'from' - 'to') || jsonb_strip_nulls(jsonb_build_object(
        'oldSetupStatus', COALESCE("payload" ->> 'oldSetupStatus', "payload" ->> 'from'),
        'newSetupStatus', COALESCE("payload" ->> 'newSetupStatus', "payload" ->> 'to')
    ))
WHERE "eventType" = 'TABLE_SETUP_STATUS_CHANGED';

-- 8. Gapless versions starting at 1 with TABLE_CREATED first.
DROP INDEX "TableHistory_tableId_version_key";
UPDATE "TableHistory" h
SET "version" = r."version"
FROM (SELECT "id",
             row_number() OVER (PARTITION BY "tableId"
                 ORDER BY ("eventType" = 'TABLE_CREATED') DESC, "version", "createdAt", "id") AS "version"
      FROM "TableHistory") r
WHERE h."id" = r."id";
CREATE UNIQUE INDEX "TableHistory_tableId_version_key" ON "TableHistory"("tableId", "version");

-- 9. Reconcile: the "Table" row was the source of truth so far. Wherever replaying the stream does not
--    yield its current state, append the missing change so that no state is lost with the columns.
CREATE TEMPORARY TABLE "_migration_replayed" AS
SELECT t."id" AS "tableId",
       t."isActive" AS "currentIsActive",
       t."setupStatus"::text AS "currentSetupStatus",
       COALESCE(
           (SELECT h."eventType" = 'TABLE_ACTIVATED'
            FROM "TableHistory" h
            WHERE h."tableId" = t."id" AND h."eventType" IN ('TABLE_ACTIVATED', 'TABLE_DEACTIVATED')
            ORDER BY h."version" DESC
            LIMIT 1),
           i."isActive"
       ) AS "replayedIsActive",
       COALESCE(
           (SELECT COALESCE(h."payload" ->> 'newSetupStatus', 'UNKNOWN')
            FROM "TableHistory" h
            WHERE h."tableId" = t."id" AND h."eventType" = 'TABLE_SETUP_STATUS_CHANGED'
            ORDER BY h."version" DESC
            LIMIT 1),
           i."setupStatus"
       ) AS "replayedSetupStatus"
FROM "Table" t
JOIN "_migration_initial" i ON i."tableId" = t."id";

INSERT INTO "TableHistory" ("id", "eventType", "tableId", "version", "createdAt", "createdBy", "occurredAt", "reason", "payload")
SELECT gen_random_uuid()::text,
       CASE WHEN r."currentIsActive" THEN 'TABLE_ACTIVATED' ELSE 'TABLE_DEACTIVATED' END::"TableHistoryEvent",
       r."tableId",
       (SELECT max(h."version") FROM "TableHistory" h WHERE h."tableId" = r."tableId") + 1,
       CURRENT_TIMESTAMP,
       'migration',
       CURRENT_TIMESTAMP,
       'Reconciled with table inventory during migration',
       jsonb_build_object('isActive', r."currentIsActive")
FROM "_migration_replayed" r
WHERE r."replayedIsActive" IS DISTINCT FROM r."currentIsActive";

INSERT INTO "TableHistory" ("id", "eventType", "tableId", "version", "createdAt", "createdBy", "occurredAt", "reason", "payload")
SELECT gen_random_uuid()::text,
       'TABLE_SETUP_STATUS_CHANGED',
       r."tableId",
       (SELECT max(h."version") FROM "TableHistory" h WHERE h."tableId" = r."tableId") + 1,
       CURRENT_TIMESTAMP,
       'migration',
       CURRENT_TIMESTAMP,
       'Reconciled with table inventory during migration',
       jsonb_build_object('oldSetupStatus', r."replayedSetupStatus", 'newSetupStatus', r."currentSetupStatus")
FROM "_migration_replayed" r
WHERE r."replayedSetupStatus" IS DISTINCT FROM r."currentSetupStatus";

DROP TABLE "_migration_ordered";
DROP TABLE "_migration_initial";
DROP TABLE "_migration_replayed";

-- 10. The business columns now live in the event stream; "Table" remains the identity anchor.
ALTER TABLE "Table" DROP CONSTRAINT "Table_capacity_check",
                    DROP CONSTRAINT "Table_name_check",
                    DROP CONSTRAINT "Table_shape_check",
                    DROP COLUMN "name",
                    DROP COLUMN "shape",
                    DROP COLUMN "minCapacity",
                    DROP COLUMN "maxCapacity",
                    DROP COLUMN "communityTable",
                    DROP COLUMN "isActive",
                    DROP COLUMN "setupStatus";

COMMIT;
