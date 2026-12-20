import {DatabaseEventRepository, EventStore, InMemoryEventStore} from "../table/history/event.repository";
import {DatabaseReservationTaskRepository, InMemoryReservationTaskRepository, ReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {
    DatabaseReservationRepository,
    InMemoryReservationRepository,
    ReservationRepository
} from "../reservation/reservation.repository";
import {AuthenticationRepository, DatabaseUserRepository, InMemoryAuthenticationRepository} from "../auth/auth.repository";
import {createKeyRingFromEnv, createSecurityCodec, SecurityCodec} from "../auth/security";
import {isProduction} from "./environment";
import {PrismaClient} from "@prisma/client";
import {createAuthPrismaClient, createPrismaClient} from "../prisma/client";
import {Configuration, Default} from "../configuration/configuration";

const reservationRepository = new InMemoryReservationRepository()
const inMemoryTableEventStore = new InMemoryEventStore();
const inMemoryReservationTaskRepository = new InMemoryReservationTaskRepository();
const inMemoryAuthenticationRepository = new InMemoryAuthenticationRepository();
let databaseUserRepository: DatabaseUserRepository | undefined;
let securityCodec: SecurityCodec | undefined;

type DatabaseRepositories = {
    prisma: PrismaClient;
    reservations: DatabaseReservationRepository;
    tableEvents: DatabaseEventRepository;
    tasks: DatabaseReservationTaskRepository;
};


let databaseRepositories: DatabaseRepositories | undefined;

/** Singleton instance of database repositories (reservation_service), initialized lazily. */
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

/** Singleton instance of database user repository (auth_service), initialized lazily. */
function getDatabaseUserRepository(): DatabaseUserRepository {
    databaseUserRepository ??= new DatabaseUserRepository(getAuthPrismaClient());
    return databaseUserRepository;
}

export async function closeDatabaseConnections(): Promise<void> {
    const clients = [databaseRepositories?.prisma, authPrismaClient];
    databaseRepositories = undefined;
    authPrismaClient = undefined;
    databaseUserRepository = undefined;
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

export function getAuthRepository(): AuthenticationRepository {
    return isProduction() ? getDatabaseUserRepository() : inMemoryAuthenticationRepository;
}

export function getSecurityCodec(): SecurityCodec {
    securityCodec ??= createSecurityCodec(createKeyRingFromEnv());
    return securityCodec;
}

export function getAuthJwtSecret(): string {
    const secret = process.env.AUTH_JWT_SECRET?.trim();
    if (!secret || Buffer.byteLength(secret) < 32) {
        throw new Error("AUTH_JWT_SECRET must be set to a value of at least 32 bytes");
    }
    return secret;
}

let configuration: Configuration | undefined;

export function getConfiguration(): Configuration {
    configuration ??= new Default();
    return configuration;
}
