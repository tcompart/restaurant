const TEST_JWT_SECRET = "bdd-test-jwt-secret-with-at-least-32-bytes";
const TEST_MASTER_KEYS = `bdd:${Buffer.alloc(32, 7).toString("base64url")}`;

export function setupApiTestEnvironment(): () => void {
    const previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        AUTH_JWT_SECRET: process.env.AUTH_JWT_SECRET,
        ACTIVE_KEY_ID: process.env.ACTIVE_KEY_ID,
        APP_MASTER_KEYS: process.env.APP_MASTER_KEYS
    };
    process.env.NODE_ENV = "PROD";
    process.env.AUTH_JWT_SECRET ??= TEST_JWT_SECRET;
    process.env.ACTIVE_KEY_ID ??= "bdd";
    process.env.APP_MASTER_KEYS ??= TEST_MASTER_KEYS;

    return () => {
        for (const [key, value] of Object.entries(previousEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    };
}
