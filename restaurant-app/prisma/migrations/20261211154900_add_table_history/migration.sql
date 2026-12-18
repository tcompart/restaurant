-- CreateEnum
CREATE TYPE "TableHistoryEvent" AS ENUM ('TABLE_STATUS_INITIALIZED', 'TABLE_ACTIVATED', 'TABLE_DEACTIVATED', 'TABLE_SETUP_STATUS_CHANGED');

-- CreateEnum
CREATE TYPE "TableHistoryReasonCode" AS ENUM ('UNKNOWN', 'MANUAL_UPDATE', 'BROKEN', 'MISSING', 'RENOVATION', 'SEASONAL_STORAGE', 'RESTORED');

-- CreateTable
CREATE TABLE "TableHistory" (
    "id" TEXT NOT NULL,
    "eventType" "TableHistoryEvent" NOT NULL,
    "tableId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" VARCHAR(255) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "reasonCode" "TableHistoryReasonCode" NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "TableHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TableHistory_tableId_version_key" ON "TableHistory"("tableId", "version");

-- AddForeignKey
ALTER TABLE "TableHistory" ADD CONSTRAINT "TableHistory_tableId_fkey"
    FOREIGN KEY ("tableId") REFERENCES "Table"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
