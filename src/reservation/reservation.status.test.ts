import {assertStatusChange, isReservationStatus, occupiesTable} from "./reservation.status";
import {ReservationStatus} from "./reservation";
import {ReservationStatusChangeError} from "../error/errorHandling";

describe("reservation status", () => {
    test.each<[ReservationStatus, ReservationStatus]>([
        ["PENDING", "CONFIRMED"],
        ["PENDING", "CANCELLED"],
        ["CONFIRMED", "SEATED"],
        ["CONFIRMED", "CANCELLED"],
        ["CONFIRMED", "NO_SHOW"],
        ["SEATED", "COMPLETED"]
    ])("allows %s to %s", (from, to) => {
        expect(() => assertStatusChange(from, to)).not.toThrow();
    });

    test.each<[ReservationStatus, ReservationStatus]>([
        ["PENDING", "PENDING"],
        ["PENDING", "SEATED"],
        ["PENDING", "NO_SHOW"],
        ["PENDING", "COMPLETED"],
        ["CONFIRMED", "PENDING"],
        ["SEATED", "CANCELLED"],
        ["SEATED", "NO_SHOW"],
        ["COMPLETED", "SEATED"],
        ["CANCELLED", "CONFIRMED"],
        ["NO_SHOW", "CONFIRMED"]
    ])("rejects %s to %s", (from, to) => {
        expect(() => assertStatusChange(from, to)).toThrow(ReservationStatusChangeError);
    });

    test.each<[ReservationStatus, boolean]>([
        ["PENDING", true],
        ["CONFIRMED", true],
        ["SEATED", true],
        ["COMPLETED", false],
        ["CANCELLED", false],
        ["NO_SHOW", false]
    ])("%s occupies the table: %s", (status, occupies) => {
        expect(occupiesTable(status)).toBe(occupies);
    });

    test.each([
        ["CONFIRMED", true],
        ["confirmed", false],
        ["UNKNOWN", false],
        [undefined, false]
    ])("%s is a reservation status: %s", (value, expected) => {
        expect(isReservationStatus(value)).toBe(expected);
    });
});
