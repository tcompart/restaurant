-- CreateEnum
CREATE TYPE "TableSetupStatus" AS ENUM ('UNKNOWN', 'SET_UP', 'STORED', 'BROKEN', 'MISSING', 'ORDERED');

-- CreateTable
CREATE TABLE "Table" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "shape" VARCHAR(255) NOT NULL,
    "minCapacity" INTEGER NOT NULL,
    "maxCapacity" INTEGER NOT NULL,
    "communityTable" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "setupStatus" "TableSetupStatus" NOT NULL DEFAULT 'UNKNOWN',

    CONSTRAINT "Table_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Table_capacity_check" CHECK ("minCapacity" >= 1 AND "maxCapacity" >= "minCapacity"),
    CONSTRAINT "Table_name_check" CHECK (length(trim("name")) > 0),
    CONSTRAINT "Table_shape_check" CHECK (length(trim("shape")) > 0)
);

-- CreateTable
CREATE TABLE "ReservationTable" (
    "reservationId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,

    CONSTRAINT "ReservationTable_pkey" PRIMARY KEY ("reservationId", "tableId")
);

-- CreateIndex
CREATE INDEX "ReservationTable_tableId_idx" ON "ReservationTable"("tableId");

-- AddForeignKey
ALTER TABLE "ReservationTable" ADD CONSTRAINT "ReservationTable_reservationId_fkey"
    FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReservationTable" ADD CONSTRAINT "ReservationTable_tableId_fkey"
    FOREIGN KEY ("tableId") REFERENCES "Table"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
