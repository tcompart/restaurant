-- CreateEnum
CREATE TYPE "public"."ZoneHistoryEvent" AS ENUM (
    'ZONE_CREATED',
    'ZONE_RENAMED',
    'ZONE_RESIZED',
    'ZONE_ACTIVATED',
    'ZONE_DEACTIVATED'
);

CREATE TYPE "public"."LayoutHistoryEvent" AS ENUM (
    'LAYOUT_CREATED',
    'LAYOUT_RENAMED',
    'LAYOUT_RESIZED',
    'LAYOUT_ACTIVATED',
    'LAYOUT_DEACTIVATED',
    'TABLE_PLACED',
    'TABLE_UNPLACED'
);

-- CreateTable
CREATE TABLE "public"."Zone" (
    "id" TEXT NOT NULL,

    CONSTRAINT "Zone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."ZoneHistory" (
    "id" TEXT NOT NULL,
    "eventType" "public"."ZoneHistoryEvent" NOT NULL,
    "zoneId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" VARCHAR(255) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reason" VARCHAR(255),
    "payload" JSONB NOT NULL,

    CONSTRAINT "ZoneHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Layout" (
    "id" TEXT NOT NULL,
    CONSTRAINT "Layout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LayoutHistory" (
    "id" TEXT NOT NULL,
    "eventType" "public"."LayoutHistoryEvent" NOT NULL,
    "layoutId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" VARCHAR(255) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reason" VARCHAR(255),
    "payload" JSONB NOT NULL,

    CONSTRAINT "LayoutHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ZoneHistory_zoneId_version_key" ON "public"."ZoneHistory"("zoneId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "LayoutHistory_layoutId_version_key" ON "public"."LayoutHistory"("layoutId", "version");

-- AddForeignKey
ALTER TABLE "public"."ZoneHistory" ADD CONSTRAINT "ZoneHistory_zoneId_fkey"
    FOREIGN KEY ("zoneId") REFERENCES "public"."Zone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LayoutHistory" ADD CONSTRAINT "LayoutHistory_layoutId_fkey"
    FOREIGN KEY ("layoutId") REFERENCES "public"."Layout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ensure reservation_service can access the new tables regardless of migration runner role
GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."Zone", "public"."ZoneHistory", "public"."Layout", "public"."LayoutHistory" TO reservation_service;