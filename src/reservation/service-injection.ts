import {FakeDatabase} from "./fake-database";
import {ReservationRepository} from "./reservationRepository";
import {DatabaseReservationRepository} from "./databaseReservationRepository";
import {DatabaseTableRepository, InMemoryTableRepository} from "../table/table.repository";
import {InMemoryReservationTaskRepository, ReservationTaskRepository} from "../table/reservation.task.repository";

const reservationRepository = new FakeDatabase();
const inMemoryTableRepository = new InMemoryTableRepository();
const inMemoryReservationTaskRepository = new InMemoryReservationTaskRepository();

export function getReservationRepository(): ReservationRepository {
    return process.env["NODE_ENV"] !== 'PROD' ? reservationRepository : new DatabaseReservationRepository();
}

export function getTableRepository() {
    return process.env["NODE_ENV"] !== 'PROD' ? inMemoryTableRepository : new DatabaseTableRepository();
}

export function getReservationTaskRepository(): ReservationTaskRepository {
    return inMemoryReservationTaskRepository;
}
