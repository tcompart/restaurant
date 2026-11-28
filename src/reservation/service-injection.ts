import {FakeDatabase} from "./fake-database";
import {ReservationRepository} from "./reservationRepository";
import {DatabaseReservationRepository} from "./databaseReservationRepository";
import {DatabaseTableRepository, InMemoryTableRepository} from "../table/table.repository";

const fakeDatabase = new FakeDatabase();
const inmemoryTableRepository = new InMemoryTableRepository();

export function getReservationRepository(): ReservationRepository {
    return process.env["NODE_ENV"] !== 'PROD' ? fakeDatabase : new DatabaseReservationRepository();
}

export function getTableRepository() {
    return process.env["NODE_ENV"] !== 'PROD' ? inmemoryTableRepository : new DatabaseTableRepository();
}