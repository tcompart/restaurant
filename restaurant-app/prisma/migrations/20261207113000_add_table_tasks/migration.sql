-- CreateEnum
CREATE TYPE "ReservationTaskType" AS ENUM ('PREPARE_TABLE', 'CLARIFY_TABLE_STATUS', 'PREPARE_COMBINATION');

-- CreateEnum
CREATE TYPE "ReservationTaskStatus" AS ENUM ('OPEN', 'DONE');

-- CreateTable
CREATE TABLE "ReservationTask" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "taskType" "ReservationTaskType" NOT NULL,
    "status" "ReservationTaskStatus" NOT NULL DEFAULT 'OPEN',
    "reason" VARCHAR(255) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdBy" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ReservationTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationTaskTable" (
    "taskId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,

    CONSTRAINT "ReservationTaskTable_pkey" PRIMARY KEY ("taskId", "tableId")
);

-- CreateIndex
CREATE INDEX "ReservationTask_status_dueAt_idx" ON "ReservationTask"("status", "dueAt");

-- CreateIndex
CREATE INDEX "ReservationTask_reservationId_idx" ON "ReservationTask"("reservationId");

-- CreateIndex
CREATE INDEX "ReservationTaskTable_tableId_idx" ON "ReservationTaskTable"("tableId");

-- AddForeignKey
ALTER TABLE "ReservationTask" ADD CONSTRAINT "ReservationTask_reservationId_fkey"
    FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationTaskTable" ADD CONSTRAINT "ReservationTaskTable_taskId_fkey"
    FOREIGN KEY ("taskId") REFERENCES "ReservationTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationTaskTable" ADD CONSTRAINT "ReservationTaskTable_tableId_fkey"
    FOREIGN KEY ("tableId") REFERENCES "Table"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


