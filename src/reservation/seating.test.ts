import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {Seating} from "./seating";
import {Reservation} from "./reservation";

dayjs.extend(duration);

describe("Seating", () => {
    const seatingDuration = dayjs.duration({minutes: 100});
    const noon = new Date(2030, 0, 15, 12, 0);
    const endOfNoonSeating = dayjs(noon).add(seatingDuration).toDate();
    const seating = new Seating({at: noon, quantity: 2}, seatingDuration);

    function reservationAt(at: Date): Reservation {
        return {at, quantity: 2} as Reservation;
    }

    it("overlaps a reservation that starts exactly when the seating ends", () => {
        expect(seating.overlaps(reservationAt(endOfNoonSeating), seatingDuration)).toBe(true);
    });

    it("does not overlap a reservation that starts one millisecond after the seating ends", () => {
        const justAfter = new Date(endOfNoonSeating.getTime() + 1);
        expect(seating.overlaps(reservationAt(justAfter), seatingDuration)).toBe(false);
    });

    it("overlaps a reservation that ends exactly when the seating starts", () => {
        const endsAtNoon = dayjs(noon).subtract(seatingDuration).toDate();
        expect(seating.overlaps(reservationAt(endsAtNoon), seatingDuration)).toBe(true);
    });

    it("does not overlap a reservation that ends one millisecond before the seating starts", () => {
        const endsJustBefore = new Date(dayjs(noon).subtract(seatingDuration).valueOf() - 1);
        expect(seating.overlaps(reservationAt(endsJustBefore), seatingDuration)).toBe(false);
    });
});
