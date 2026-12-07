import {Identifiable} from "./reservation.impl";
import {Reservation} from "./reservation";

export interface ReservationRepository {
    create(reservation: Reservation): Promise<Identifiable>

    reserveAtomically(tableIds: {tableId: string}[], at: Date, decide: (existing: Reservation[]) => Reservation | null): Promise<boolean>;

    read(at: Date): Promise<Reservation[]>;

    // Both endpoints are inclusive; filters reservation start times.
    read(min: Date, max: Date): Promise<Reservation[]>;

    delete(id: string): Promise<Identifiable | null>;
}