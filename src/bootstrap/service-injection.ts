import {DatabaseTableRepository, InMemoryTableRepository, TableRepository} from "../table/table.repository";
import {DatabaseReservationTaskRepository, InMemoryReservationTaskRepository, ReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {
    DatabaseReservationRepository,
    InMemoryReservationRepository,
    ReservationRepository
} from "../reservation/reservation.repository";
import {isProduction} from "./environment";
import {PrismaClient} from "@prisma/client";
import {createPrismaClient} from "../prisma/client";

const reservationRepository = new InMemoryReservationRepository()
const inMemoryTableRepository = new InMemoryTableRepository();
const inMemoryReservationTaskRepository = new InMemoryReservationTaskRepository();

type DatabaseRepositories = {
    prisma: PrismaClient;
    reservations: DatabaseReservationRepository;
    tables: DatabaseTableRepository;
    tasks: DatabaseReservationTaskRepository;
};

/**
 * In PROD all repositories share one Prisma client and therefore one connection pool per process.
 * It is created on first use and closed by closeDatabaseConnections() on shutdown.
 */
let databaseRepositories: DatabaseRepositories | undefined;

function getDatabaseRepositories(): DatabaseRepositories {
    if (!databaseRepositories) {
        const prisma = createPrismaClient();
        databaseRepositories = {
            prisma,
            reservations: new DatabaseReservationRepository(prisma),
            tables: new DatabaseTableRepository(prisma),
            tasks: new DatabaseReservationTaskRepository(prisma)
        };
    }
    return databaseRepositories;
}

export async function closeDatabaseConnections(): Promise<void> {
    if (!databaseRepositories) {
        return;
    }
    const {prisma} = databaseRepositories;
    databaseRepositories = undefined;
    await prisma.$disconnect();
}

export function getReservationRepository(): ReservationRepository {
    return isProduction() ? getDatabaseRepositories().reservations : reservationRepository;
}

export function getTableRepository(): TableRepository {
    return isProduction() ? getDatabaseRepositories().tables : inMemoryTableRepository;
}

export function getReservationTaskRepository(): ReservationTaskRepository {
    return isProduction() ? getDatabaseRepositories().tasks : inMemoryReservationTaskRepository;
}
