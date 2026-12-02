import {Reservation} from "./reservation";
import {Duration} from "dayjs/plugin/duration";
import dayjs from "dayjs";

/**
 * A seating represents a reservation for a certain number of people at a certain time.
 * It is used to determine if a table can accommodate a reservation.
 */
export class Seating {
    private readonly _quantity!: number;
    private readonly _starts: Date;
    private readonly _ends: Date;
    private readonly _reservation: Reservation;

    constructor(reservation: Pick<Reservation, "at" | "quantity">, seatingDuration: Duration) {
        this._starts = new Date((reservation.at as Date));
        this._ends = dayjs(reservation.at).add(seatingDuration).toDate();
        this._quantity = reservation.quantity;
        this._reservation = reservation as Reservation;
    }

    overlaps(reservation: Reservation, seatingDuration: Duration): boolean {
        const start: Date = new Date(reservation.at);
        const end: Date = dayjs(new Date(reservation.at)).add(seatingDuration).toDate();
        const reservationStartConflicts = start.valueOf() >= this._starts.valueOf() && start.valueOf() <= this._ends.valueOf();
        const reservationEndConflicts = end.valueOf() >= this._starts.valueOf() && end.valueOf() <= this._ends.valueOf();
        return reservationStartConflicts || reservationEndConflicts;
    }

    get quantity() {
        return this._quantity;
    }

    get reservation() {
        return this._reservation;
    }
}