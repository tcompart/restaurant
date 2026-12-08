import {Duration} from "dayjs/plugin/duration";
import dayjs from "dayjs";
import {Reservation} from "./reservation";
import Table from "../table/table";
import {TimeOfDay} from "../time/timeOfDay";
import {Seating} from "./seating";
import {BadRequest, TooManyReservationError} from "../error/errorHandling";

// The Maitre de Salle is responsible for managing the reservations and ensuring that the restaurant can accommodate them.
// * ideas: emailReservation, PostSMTPOffice,
export default class MaitreDeSalle {
    private readonly opens: TimeOfDay;
    private readonly lastSeating: TimeOfDay;
    private readonly seatingDuration: Duration;
    private readonly tables: Table[];

    constructor(opens: TimeOfDay, lastSeating: TimeOfDay, seatingDuration: Duration, tables: Table[]) {
        this.opens = opens;
        this.lastSeating = lastSeating;
        this.seatingDuration = seatingDuration;
        this.tables = tables;
    }

    willAccept(now: Date, existingReservations: Reservation[], reservation : Reservation) {
        return this.canAccommodate(now, reservation.at, existingReservations, reservation.quantity);
    }

    isAvailable(at: Date, existingReservations: Reservation[], quantity: number): boolean {
        return this.canAccommodate(at, at, existingReservations, quantity);
    }

    getAvailableDates(from: Date, to: Date, existingReservations: Reservation[], quantity: number): Date[] {
        const slots: Date[] = [];

        const slot = new Date(from);
        slot.setHours(from.getHours(), from.getMinutes(), 0, 0);
        slot.setMinutes(Math.floor(slot.getMinutes() / 30) * 30, 0, 0);

        if (slot.getTime() < from.getTime()) {
            slot.setMinutes(slot.getMinutes() + 30);
        }

        while (slot.getTime() < to.getTime()) {
            if (this.isAvailable(slot, existingReservations, quantity)) {
                slots.push(new Date(slot));
            }
            slot.setMinutes(slot.getMinutes() + 30);
        }

        return slots;
    }

    allocate(relevantReservations: Reservation[], tables: Table[]): Table[] {
        // Simulate seating for overlapping reservations and return the remaining free tables.
        const remainingTables = [...tables];

        for (const relevantReservation of relevantReservations) {
            const seating = new Seating(relevantReservation, this.seatingDuration);
            const table = remainingTables
                .filter(candidate => candidate.fits(seating))
                .sort((a, b) => a.maxCapacity - b.maxCapacity)[0];

            if (!table) {
                throw new TooManyReservationError();
            }

            this.reserveTable(table, remainingTables);
        }
        return remainingTables;
    }

    private reserveTable(table: Table, remainingTables: Table[]): void {
        // Standard tables are exclusive and must be removed once occupied.
        if (table.isCommunityTable) {
            return;
        }

        const index = remainingTables.findIndex(candidate => candidate.id === table.id);
        if (index >= 0) {
            remainingTables.splice(index, 1);
        }
    }

    findAvailableTables(candidateAt: Date | string, quantity: number, existingReservations: Reservation[], tables: Table[] = this.tables): Table[] {
        const candidateSeating = new Seating({at: candidateAt, quantity}, this.seatingDuration);
        const overlappingReservations = existingReservations
            .filter(reservation => candidateSeating.overlaps(reservation, this.seatingDuration));

        const remainingTablesAfterSingle = tables
            .filter(table => this.canSeatOnTable(table, candidateSeating, overlappingReservations))
            .sort((a, b) => a.maxCapacity - b.maxCapacity);

        if (remainingTablesAfterSingle.length > 0) {
            return [remainingTablesAfterSingle[0]];
        }
        return this.findMultipleAvailableTables(tables, overlappingReservations, quantity);
    }

    private findMultipleAvailableTables(tables: Table[], overlappingReservations: Reservation[], requiredMinimum: number) {
        const minimumTables: Table[] = [];
        let capacity = 0;
        const remainingTables = [...tables]
            .sort((a, b) => this.getAvailableCapacityOnTable(b, overlappingReservations) - this.getAvailableCapacityOnTable(a, overlappingReservations));
        capacity = this.findRemainingCapacity(remainingTables, minimumTables, overlappingReservations, capacity, requiredMinimum);

        return capacity >= requiredMinimum ? minimumTables : [];
    }

    private findRemainingCapacity(sorted: Table[], result: Table[], overlappingReservations: Reservation[], capacity: number, quantity: number) {
        for (const table of sorted) {
            if (!this.isCompatible(table, result)) {
                continue;
            }

            const availableCapacity = this.getAvailableCapacityOnTable(table, overlappingReservations);
            if (availableCapacity <= 0) {
                continue;
            }

            result.push(table);
            capacity += availableCapacity;
            if (capacity >= quantity) {
                break;
            }
        }
        return capacity;
    }

    private canAccommodate(checkAt: Date, seatingAt: Date | string, existingReservations: Reservation[], quantity: number): boolean {
        if (this.tables.length <= 0) {
            throw new BadRequest("Maître De Salle does not accept reservation", "400");
        }

        if (this.isInvalidReservationRequest(checkAt)) {
            return false;
        }

        const seating = new Seating({at: seatingAt, quantity}, this.seatingDuration);
        const relevantReservations = existingReservations
            .filter(reservation => seating.overlaps(reservation, this.seatingDuration));

        const hasTableAssignments = relevantReservations.some(reservation => (reservation.tables?.length ?? 0) > 0);
        if (hasTableAssignments) {
            return this.findAvailableTables(seatingAt, quantity, relevantReservations, this.tables).length > 0;
        }

        const remainingTables = this.allocate(relevantReservations, this.tables);
        return this.findAvailableTables(seatingAt, quantity, [], remainingTables).length > 0;
    }

    private isInvalidReservationRequest(now: Date): boolean {
        return this.tables.length == 0 ||
            dayjs(now).isBefore(this.opens.atDate(now).toDate()) ||
            dayjs(now).isAfter(this.lastSeating.atDate(now).toDate());
    }

    private getAvailableCapacityOnTable(table: Table, overlappingReservations: Reservation[]): number {
        const reservationsForTable = overlappingReservations
            .filter(reservation => this.reservationUsesTable(reservation, table.id));

        if (reservationsForTable.length === 0) {
            return table.maxCapacity;
        }

        if (!table.isCommunityTable) {
            return 0;
        }

        const occupiedSeats = reservationsForTable.reduce((sum, reservation) => sum + reservation.quantity, 0);
        return Math.max(0, table.maxCapacity - occupiedSeats);
    }

    private canSeatOnTable(table: Table, candidateSeating: Seating, overlappingReservations: Reservation[]): boolean {
        if (!table.fits(candidateSeating)) {
            return false;
        }

        const reservationsForTable = overlappingReservations
            .filter(reservation => this.reservationUsesTable(reservation, table.id));

        if (reservationsForTable.length === 0) {
            return true;
        }

        if (!table.isCommunityTable) {
            return false;
        }

        const occupiedSeats = reservationsForTable.reduce((sum, reservation) => sum + reservation.quantity, 0);
        return occupiedSeats + candidateSeating.quantity <= table.maxCapacity;
    }

    private reservationUsesTable(reservation: Reservation, tableId: string): boolean {
        if (!reservation.tables || reservation.tables.length === 0) {
            return false;
        }

        return reservation.tables.some(tableRef => tableRef.tableId === tableId);
    }

    private isCompatible(table: Table, selected: Table[]): boolean {
        if (selected.some(s => s.id === table.id)) return false; // kein Duplikat
        if (selected.length === 0) return true;

        const selectedHasCommunity = selected.some(s => s.isCommunityTable);

        // Empfehlung: Community nicht mit anderen Tischen mischen
        if (table.isCommunityTable) return false;
        if (selectedHasCommunity) return false;

        // Standard + Standard erlaubt
        return true;
    }
}