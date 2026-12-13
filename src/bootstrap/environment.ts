const DEFAULT_PORT = "3000";

/**
 * PROD runs against the database defined by DATABASE_URL; every other environment uses in-memory repositories.
 * The check ignores case, so "prod" and "PROD" mean the same.
 */
export function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.NODE_ENV?.trim().toUpperCase() === "PROD";
}

export function getPort(env: NodeJS.ProcessEnv = process.env): string {
    const port = env.PORT?.trim();
    return port ? port : DEFAULT_PORT;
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
