import {Reservation} from "../reservation/reservation";
import Table from "../table/table";
import {ReservationTaskEntity, ReservationTaskType} from "./reservationTask";

const TASK_COMPLETION_RULES: Partial<Record<ReservationTaskType, (tables: (Table | null)[]) => string | null>> = {
    CLARIFY_TABLE_STATUS: (tables) =>
        tables.some(table => table?.setupStatus === "UNKNOWN")
            ? "Cannot complete clarification task while table status is UNKNOWN"
            : null,
    PREPARE_TABLE: (tables) =>
        tables.some(table => table?.setupStatus !== "SET_UP")
            ? "Cannot complete preparation task while table status is not SET_UP"
            : null,
    PREPARE_COMBINATION: (tables) =>
        tables.some(table => table?.setupStatus !== "SET_UP")
            ? "Cannot complete combination task while any table is not SET_UP"
            : null,
};

export class ReservationTaskCompletionPolicy {
    assertTablesAllowCompletion(task: ReservationTaskEntity, tables: (Table | null)[]): void {
        const rule = TASK_COMPLETION_RULES[task.taskType];
        const error = rule?.(tables);
        if (error) {
            throw new Error(error);
        }
    }

    assertCombinationReservationsAllowCompletion(task: ReservationTaskEntity, reservations: Reservation[]): void {
        const blockedByOtherReservation = reservations.some(reservation =>
            reservation.id !== task.reservationId &&
            (reservation.tables ?? []).some(link => task.tableIds.includes(link.tableId))
        );
        if (blockedByOtherReservation) {
            throw new Error("Cannot complete combination task while any table is occupied");
        }
    }
}
