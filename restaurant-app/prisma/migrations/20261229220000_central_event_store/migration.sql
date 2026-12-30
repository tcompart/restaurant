-- Moves the table history into a central event store, so that zones and layouts can later be stored as
-- event streams of their own. A stream is addressed by stream type and stream id; the table streams keep
-- their events, versions and ids. The foreign key to "Table" is dropped because a generic stream id cannot
-- reference it; the application still creates the "Table" row when a table stream is opened.
--
-- Every event has a global, gapless position taken from the single counter row "EventPosition" inside the
-- appending transaction. Its row lock serializes appends, so positions follow the commit order and a reader
-- never sees a later position before an earlier one. Snapshots store the state of a projection up to a
-- position; they are a cache that can always be rebuilt from the events.

-- CreateTable
CREATE TABLE "Event" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "streamType" VARCHAR(50) NOT NULL,
    "streamId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "eventType" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" VARCHAR(255) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reason" VARCHAR(255),
    "payload" JSONB NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Event_position_key" ON "Event"("position");

-- CreateIndex
CREATE UNIQUE INDEX "Event_streamType_streamId_version_key" ON "Event"("streamType", "streamId", "version");

-- CreateTable
CREATE TABLE "EventPosition" (
    "id" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "EventPosition_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EventPosition_single_row" CHECK ("id" = 1)
);

-- CreateTable
CREATE TABLE "Snapshot" (
    "id" TEXT NOT NULL,
    "projection" VARCHAR(100) NOT NULL,
    "projectionVersion" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "state" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Snapshot_projection_projectionVersion_position_key" ON "Snapshot"("projection", "projectionVersion", "position");

-- Migrate the table history, numbered in the order it has been read so far (per stream ordered by version)
INSERT INTO "Event" ("id", "position", "streamType", "streamId", "version", "eventType", "createdAt", "createdBy", "occurredAt", "reason", "payload")
SELECT "id",
       ROW_NUMBER() OVER (ORDER BY "version", "createdAt", "tableId"),
       'TABLE', "tableId", "version", "eventType"::text, "createdAt", "createdBy", "occurredAt", "reason", "payload"
FROM "TableHistory";

INSERT INTO "EventPosition" ("id", "value") SELECT 1, COALESCE(max("position"), 0) FROM "Event";

-- DropTable
DROP TABLE "TableHistory";

-- DropEnum
DROP TYPE "TableHistoryEvent";
