import {PrismaClient} from "@prisma/client";
import {PrismaPg} from "@prisma/adapter-pg";
import {Pool} from "pg";
import {getAuthDatabaseUrl, getReservationDatabaseUrl} from "../bootstrap/environment";

const DEFAULT_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/postgres";

/** Client for the DB role reservation_service (public schema only). */
export function createPrismaClient(databaseUrl = getReservationDatabaseUrl(DEFAULT_DATABASE_URL)): PrismaClient {
    return createClient(databaseUrl);
}

/** Client for the DB role auth_service (auth schema only). */
export function createAuthPrismaClient(databaseUrl = getAuthDatabaseUrl(DEFAULT_DATABASE_URL)): PrismaClient {
    return createClient(databaseUrl);
}

function createClient(databaseUrl: string): PrismaClient {
    const pool = new Pool({connectionString: databaseUrl});
    const adapter = new PrismaPg(pool);
    const client = new PrismaClient({adapter});
    const disconnect = typeof client.$disconnect === "function" ? client.$disconnect.bind(client) : undefined;

    if (disconnect) {
        client.$disconnect = async () => {
            await disconnect();
            await pool.end();
        };
    }

    return client;
}


