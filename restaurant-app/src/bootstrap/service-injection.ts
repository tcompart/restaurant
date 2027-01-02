import {DatabaseEventStore, EventStore, InMemoryEventStore} from "../eventstore/event.store";
import {DatabaseReservationTaskRepository, InMemoryReservationTaskRepository, ReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {
    DatabaseReservationRepository,
    InMemoryReservationRepository,
    ReservationRepository
} from "../reservation/reservation.repository";
import {AuthenticationRepository, DatabaseUserRepository, InMemoryAuthenticationRepository} from "../auth/auth.repository";
import {AdminSetupStore} from "../auth/admin.setup";
import {createKeyRingFromEnv, createSecurityCodec, SecurityCodec} from "../auth/encryption/security";
import {isProduction, usesPostgresStorage} from "./environment";
import {PrismaClient} from "@prisma/client";
import {createAuthPrismaClient, createPrismaClient} from "../prisma/client";
import {Configuration, Default} from "../configuration/configuration";
import {createMailerSendNotifier} from "../auth/notifier/mailsender.notifier";
import {createMailpitNotifier} from "../auth/notifier/mailpit.notifier";
import {createSevenIoSmsNotifier} from "../auth/notifier/seven.sms.notifier";
import {createLocalSmsNotifier} from "../auth/notifier/local.sms.notifier";
import {SmsNotifier} from "../auth/notifier/notifier.types";
import type {VerificationDelivery} from "../auth/auth.service";
import {SmsDeliveryUnavailableError, VerificationDeliveryUnavailableError} from "../auth/auth.errors";

const reservationRepository = new InMemoryReservationRepository()
const inMemoryEventStore = new InMemoryEventStore();
const inMemoryReservationTaskRepository = new InMemoryReservationTaskRepository();
const inMemoryAuthenticationRepository = new InMemoryAuthenticationRepository();
const adminSetupStore = new AdminSetupStore();
const MAILERSEND_FROM_EMAIL = "noreply@test-51ndgwveow5lzqx8.mlsender.net";
let databaseUserRepository: DatabaseUserRepository | undefined;
let securityCodec: SecurityCodec | undefined;

type DatabaseRepositories = {
    prisma: PrismaClient;
    reservations: DatabaseReservationRepository;
    events: DatabaseEventStore;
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
            events: new DatabaseEventStore(prisma),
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
    await Promise.all(clients.filter(client => client !== undefined).map(client => client.$disconnect()));
}

export function getReservationRepository(): ReservationRepository {
    return usesPostgresStorage() ? getDatabaseRepositories().reservations : reservationRepository;
}

/** The central event store is the single source of truth for tables; read them through a TableView. */
export function getEventStore(): EventStore {
    return usesPostgresStorage() ? getDatabaseRepositories().events : inMemoryEventStore;
}

export function getReservationTaskRepository(): ReservationTaskRepository {
    return usesPostgresStorage() ? getDatabaseRepositories().tasks : inMemoryReservationTaskRepository;
}

export function getAuthRepository(): AuthenticationRepository {
    return usesPostgresStorage() ? getDatabaseUserRepository() : inMemoryAuthenticationRepository;
}

export function getAdminSetupStore(): AdminSetupStore {
    return adminSetupStore;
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

export function getVerificationDelivery(): VerificationDelivery {
    return emailDelivery("verifizierung", "VERIFICATION_PAGE_URL");
}

export function getPasswordResetDelivery(): VerificationDelivery {
    return emailDelivery("passwort-zuruecksetzen", "PASSWORD_RESET_PAGE_URL");
}

function emailDelivery(page: string, pageUrlEnv: string): VerificationDelivery {
    const production = isProduction();
    const provider = production ? "mailersend" : process.env.EMAIL_PROVIDER?.trim() || "mailpit";
    const pageUrl = production
        ? `https://app.nicoco.de/${page}/`
        : process.env[pageUrlEnv]?.trim() || `http://localhost:3000/${page}/`;

    const url = validatedPageUrl(pageUrl, pageUrlEnv);
    if (provider === "mailpit") {
        return {notifier: createMailpitNotifier(), pageUrl: url.toString()};
    }
    if (provider === "mailersend") {
        const apiToken = process.env.MAILERSEND_API_TOKEN?.trim();
        if (!apiToken || (!production && !process.env[pageUrlEnv]?.trim())) {
            throw new VerificationDeliveryUnavailableError();
        }
        return {
            notifier: createMailerSendNotifier({apiToken, fromEmail: MAILERSEND_FROM_EMAIL, fromName: "Restaurant"}),
            pageUrl: url.toString()
        };
    }
    throw new Error(`Unknown EMAIL_PROVIDER: ${provider}`);
}

export function getAdminSetupPageUrl(): string {
    const pageUrl = isProduction()
        ? "https://app.nicoco.de/admin-setup/"
        : process.env.ADMIN_SETUP_PAGE_URL?.trim() || "http://localhost:3000/admin-setup/";
    return validatedPageUrl(pageUrl, "ADMIN_SETUP_PAGE_URL").toString();
}

function validatedPageUrl(pageUrl: string, envName: string): URL {
    let url: URL;
    try {
        url = new URL(pageUrl);
    } catch {
        throw new Error(`${envName} must be an absolute URL`);
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
        throw new Error(`${envName} must be an HTTP(S) URL without credentials or a fragment`);
    }
    if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
        throw new Error(`${envName} must use HTTPS except on localhost`);
    }
    return url;
}

let configuration: Configuration | undefined;

export function getConfiguration(): Configuration {
    configuration ??= new Default();
    return configuration;
}

let localSmsNotifier: SmsNotifier | undefined;

export function getSmsNotifier(): SmsNotifier {
    const apiKey = process.env.SEVEN_IO_API_KEY?.trim();
    if (apiKey) {
        const sender = process.env.SEVEN_IO_SENDER?.trim();
        return createSevenIoSmsNotifier({apiKey, ...(sender ? {sender} : {})});
    }
    if (isProduction()) {
        throw new SmsDeliveryUnavailableError();
    }
    localSmsNotifier ??= createLocalSmsNotifier();
    return localSmsNotifier;
}
