import {Reservation} from "../reservation/reservation";
import Table from "../table/table";
import {ReservationTaskEntity} from "./reservationTask";

export type CompletionBlocker = {
    code: "TABLE_STATUS_UNKNOWN" | "TABLE_NOT_SET_UP" | "TABLE_OCCUPIED";
    tableIds: string[];
    message: string;
};

export class ReservationTaskCompletionPolicy {

    getBlockedHints(
        task: ReservationTaskEntity,
        tables: (Table | null)[],
        reservations: Reservation[]
    ): CompletionBlocker[] {
        const tableBlockers = this.getTableBlockers(task, tables);
        if (tableBlockers.length > 0) {
            return tableBlockers;
        }
        if (task.taskType !== "PREPARE_COMBINATION") {
            return [];
        }
        return this.getReservationBlockers(task, reservations);
    }

    private getTableBlockers(
        task: ReservationTaskEntity,
        tables: (Table | null)[]
    ): CompletionBlocker[] {
        const blockedTableIds = tables.flatMap((table, index) => {
            const blocked = task.taskType === "CLARIFY_TABLE_STATUS"
                ? table?.setupStatus === "UNKNOWN"
                : table?.setupStatus !== "SET_UP";

            return blocked ? [task.tableIds[index]] : [];
        });

        if (blockedTableIds.length === 0) {
            return [];
        }

        switch (task.taskType) {
            case "CLARIFY_TABLE_STATUS":
                return [{
                    code: "TABLE_STATUS_UNKNOWN",
                    tableIds: blockedTableIds,
                    message: "Cannot complete clarification task while table status is UNKNOWN"
                }];
            case "PREPARE_TABLE":
                return [{
                    code: "TABLE_NOT_SET_UP",
                    tableIds: blockedTableIds,
                    message: "Cannot complete preparation task while table status is not SET_UP"
                }];
            case "PREPARE_COMBINATION":
                return [{
                    code: "TABLE_NOT_SET_UP",
                    tableIds: blockedTableIds,
                    message: "Cannot complete combination task while any table is not SET_UP"
                }];
        }
    }

    private getReservationBlockers(
        task: ReservationTaskEntity,
        reservations: Reservation[]
    ): CompletionBlocker[] {
        const blockedByOtherReservation = reservations.some(reservation =>
            reservation.id !== task.reservationId &&
            (reservation.tables ?? []).some(link => task.tableIds.includes(link.tableId))
        );
        if (blockedByOtherReservation) {
            return [{
                code: "TABLE_OCCUPIED",
                tableIds: task.tableIds,
                message: "Cannot complete combination task while any table is occupied"
            }];
        }
        return [];
    }
}
