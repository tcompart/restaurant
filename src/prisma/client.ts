import {PrismaClient} from "@prisma/client";
import {PrismaPg} from "@prisma/adapter-pg";
import {Pool} from "pg";
import {getDatabaseUrl} from "../bootstrap/environment";

const DEFAULT_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/postgres";

export function createPrismaClient(databaseUrl = getDatabaseUrl(DEFAULT_DATABASE_URL)): PrismaClient {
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


