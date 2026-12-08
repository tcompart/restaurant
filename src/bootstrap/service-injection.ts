import {DatabaseTableRepository, InMemoryTableRepository, TableRepository} from "../table/table.repository";
import {DatabaseReservationTaskRepository, InMemoryReservationTaskRepository, ReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {
    DatabaseReservationRepository,
    InMemoryReservationRepository,
    ReservationRepository
} from "../reservation/reservation.repository";

const reservationRepository = new InMemoryReservationRepository()
const inMemoryTableRepository = new InMemoryTableRepository();
const inMemoryReservationTaskRepository = new InMemoryReservationTaskRepository();

export function getReservationRepository(): ReservationRepository {
    return process.env["NODE_ENV"] !== 'PROD' ? reservationRepository : new DatabaseReservationRepository();
}

export function getTableRepository(): TableRepository {
    return process.env["NODE_ENV"] !== 'PROD' ? inMemoryTableRepository : new DatabaseTableRepository();
}

export function getReservationTaskRepository(): ReservationTaskRepository {
    return process.env["NODE_ENV"] !== 'PROD' ? inMemoryReservationTaskRepository : new DatabaseReservationTaskRepository();
}