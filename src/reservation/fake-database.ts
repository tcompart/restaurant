import {Identifiable, ReservationImpl} from "./reservation.impl";
import {Reservation} from "./reservation";
import {ReservationRepository} from "./reservationRepository";
import {BadRequest} from "./errorHandling";
import * as crypto from "node:crypto";
import {ReservationDTO} from "./reservation.dto";

export class FakeDatabase extends Array<ReservationImpl> implements ReservationRepository {
  create(reservation: Reservation): Promise<Identifiable> {
    const reservationImpl = new ReservationImpl(String(reservation.at), reservation.email, reservation.name, reservation.quantity, reservation.tables ?? null);
    reservationImpl.id = crypto.randomUUID();
    this.push(reservationImpl);
    return Promise.resolve(reservationImpl);
  }

  async read(at: Date, max?: Date): Promise<Reservation[]> {
    if (max) {
      if (at.getTime() > max.getTime()) {
        throw new BadRequest("Start date is after end date.", "400");
      }
      return this.filter(r => r.at >= at && r.at <= max);
    }
    return this.filter(r => new Date(r.at).toDateString() === at.toDateString());
  }

  getById(id: string): Reservation | null {
    const reservation = this.find(r => r.id === id);
    return reservation || null;
  }

  removeElementWithId = (value: string): Identifiable | null => {
    for (let i = 0; i < this.length; i++) {
      if (this[i].id === value) {
        return this.splice(i, 1)[0];
      }
    }
    throw new Error("Nothing found");
  }

  delete(id: string): Promise<Identifiable | null> {
    return Promise.resolve(this.removeElementWithId(id));
  }

  reserveAtomically(tableIds: {tableId: string}[], at: Date, decide: (existing: Reservation[]) => (Reservation | null)): Promise<boolean> {
    const existing = this.filter(
        r => r.tables && r.tables.some(t => tableIds.map(t => t.tableId).includes(t.tableId)) && r.at.getTime() === at.getTime()
    ).map(r => new ReservationDTO(r.at.toISOString(), r.email, r.name, r.quantity, r.tables));
    const reservation = decide(existing);
    if (!reservation) return Promise.resolve(false);
    this.push(new ReservationImpl(reservation.at, reservation.email, reservation.name, reservation.quantity, tableIds.map(tableId => ({tableId: tableId.tableId}))));
    return Promise.resolve(true);
  }

}
