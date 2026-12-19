import {DatabaseEventRepository, EventStore, InMemoryEventStore} from "../table/history/event.repository";
import {DatabaseReservationTaskRepository, InMemoryReservationTaskRepository, ReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {
    DatabaseReservationRepository,
    InMemoryReservationRepository,
    ReservationRepository
} from "../reservation/reservation.repository";
import {isProduction} from "./environment";
import {PrismaClient} from "@prisma/client";
import {createAuthPrismaClient, createPrismaClient} from "../prisma/client";
import {Configuration, Default} from "../configuration/configuration";

const reservationRepository = new InMemoryReservationRepository()
const inMemoryTableEventStore = new InMemoryEventStore();
const inMemoryReservationTaskRepository = new InMemoryReservationTaskRepository();

type DatabaseRepositories = {
    prisma: PrismaClient;
    reservations: DatabaseReservationRepository;
    tableEvents: DatabaseEventRepository;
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
            tableEvents: new DatabaseEventRepository(prisma),
            tasks: new DatabaseReservationTaskRepository(prisma)
        };
    }
    return databaseRepositories;
}

/** Separate client with its own DB role, so that user data stays isolated from the reservation role. */
let authPrismaClient: PrismaClient | undefined;

export function getAuthPrismaClient(): PrismaClient {
    authPrismaClient ??= createAuthPrismaClient();
    return authPrismaClient;
}

export async function closeDatabaseConnections(): Promise<void> {
    const clients = [databaseRepositories?.prisma, authPrismaClient];
    databaseRepositories = undefined;
    authPrismaClient = undefined;
    await Promise.all(clients.map(client => client?.$disconnect()));
}

export function getReservationRepository(): ReservationRepository {
    return isProduction() ? getDatabaseRepositories().reservations : reservationRepository;
}

/** The table event store is the single source of truth for tables; read them through a TableView. */
export function getTableEventStore(): EventStore {
    return isProduction() ? getDatabaseRepositories().tableEvents : inMemoryTableEventStore;
}

export function getReservationTaskRepository(): ReservationTaskRepository {
    return isProduction() ? getDatabaseRepositories().tasks : inMemoryReservationTaskRepository;
}

let configuration: Configuration | undefined;

export function getConfiguration(): Configuration {
    configuration ??= new Default();
    return configuration;
}
