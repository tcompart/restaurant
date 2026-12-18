import {ReservationStatus} from "./reservation";
import {ReservationStatusChangeError} from "../error/errorHandling";

const NEXT_STATUSES: Readonly<Record<ReservationStatus, ReadonlyArray<ReservationStatus>>> = {
    PENDING: ["CONFIRMED", "CANCELLED"],
    CONFIRMED: ["SEATED", "CANCELLED", "NO_SHOW"],
    SEATED: ["COMPLETED"],
    COMPLETED: [],
    CANCELLED: [],
    NO_SHOW: []
};

export const OCCUPYING_STATUSES: ReadonlyArray<ReservationStatus> = ["PENDING", "CONFIRMED", "SEATED"];

export function isReservationStatus(value: unknown): value is ReservationStatus {
    return typeof value === "string" && Object.hasOwn(NEXT_STATUSES, value);
}

export function occupiesTable(status: ReservationStatus): boolean {
    return OCCUPYING_STATUSES.includes(status);
}

export function assertStatusChange(from: ReservationStatus, to: ReservationStatus): void {
    if (!NEXT_STATUSES[from].includes(to)) {
        throw new ReservationStatusChangeError(from, to);
    }
}
