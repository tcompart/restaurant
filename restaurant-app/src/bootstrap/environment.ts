const DEFAULT_PORT = "3000";

export type StorageProvider = "memory" | "postgres";

/**
 * PROD always uses postgres. Outside of PROD, STORAGE_PROVIDER selects between
 * "memory" (default) and "postgres" so local development can use PostgreSQL
 * while keeping local CORS and email settings.
 */
export function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.NODE_ENV?.trim().toUpperCase() === "PROD";
}

export function getStorageProvider(env: NodeJS.ProcessEnv = process.env): StorageProvider {
    if (isProduction(env)) {
        return "postgres";
    }
    const raw = env.STORAGE_PROVIDER?.trim().toLowerCase();
    if (!raw || raw === "memory") {
        return "memory";
    }
    if (raw === "postgres") {
        return "postgres";
    }
    throw new Error(`Unknown STORAGE_PROVIDER: ${env.STORAGE_PROVIDER}`);
}

export function usesPostgresStorage(env: NodeJS.ProcessEnv = process.env): boolean {
    return getStorageProvider(env) === "postgres";
}

export function getPort(env: NodeJS.ProcessEnv = process.env): string {
    const port = env.PORT?.trim();
    return port || DEFAULT_PORT;
}

/**
 * Returns the configured database URL. In PROD a missing DATABASE_URL is a configuration error;
 * outside of PROD the given fallback is used.
 */
export function getDatabaseUrl(fallback: string, env: NodeJS.ProcessEnv = process.env): string {
    const url = env.DATABASE_URL?.trim();
    if (url) {
        return url;
    }
    if (isProduction(env)) {
        throw new Error("DATABASE_URL must be set when NODE_ENV is PROD");
    }
    return fallback;
}

function getRoleDatabaseUrl(name: string, fallback: string, env: NodeJS.ProcessEnv): string {
    const url = env[name]?.trim();
    if (url) {
        return url;
    }
    if (isProduction(env)) {
        throw new Error(`${name} must be set when NODE_ENV is PROD`);
    }
    return fallback;
}

/** Connection URL of the DB role reservation_service, which may only access the public schema. */
export function getReservationDatabaseUrl(fallback: string, env: NodeJS.ProcessEnv = process.env): string {
    return getRoleDatabaseUrl("RESERVATION_DATABASE_URL", fallback, env);
}

/** Connection URL of the DB role auth_service, which may only access the auth schema. */
export function getAuthDatabaseUrl(fallback: string, env: NodeJS.ProcessEnv = process.env): string {
    return getRoleDatabaseUrl("AUTH_DATABASE_URL", fallback, env);
}
