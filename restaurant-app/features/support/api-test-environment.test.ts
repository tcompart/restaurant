import {setupApiTestEnvironment} from "./api-test-environment";

describe("API test environment", () => {
    const keys = ["NODE_ENV", "AUTH_JWT_SECRET", "ACTIVE_KEY_ID", "APP_MASTER_KEYS"] as const;
    let original: Record<string, string | undefined>;

    beforeEach(() => {
        original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    });

    afterEach(() => {
        for (const key of keys) {
            if (original[key] === undefined) delete process.env[key];
            else process.env[key] = original[key];
        }
    });

    test("sets defaults and removes values that were originally absent", () => {
        for (const key of keys) delete process.env[key];

        const restore = setupApiTestEnvironment();

        expect(process.env.NODE_ENV).toBe("PROD");
        expect(process.env.AUTH_JWT_SECRET).toBe("bdd-test-jwt-secret-with-at-least-32-bytes");
        expect(process.env.ACTIVE_KEY_ID).toBe("bdd");
        expect(process.env.APP_MASTER_KEYS).toBe(`bdd:${Buffer.alloc(32, 7).toString("base64url")}`);
        restore();
        for (const key of keys) expect(process.env[key]).toBeUndefined();
    });

    test("preserves configured values and restores the original environment", () => {
        process.env.NODE_ENV = "LOCAL";
        process.env.AUTH_JWT_SECRET = "configured-secret";
        process.env.ACTIVE_KEY_ID = "configured-key";
        process.env.APP_MASTER_KEYS = "configured-keys";

        const restore = setupApiTestEnvironment();

        expect(process.env.NODE_ENV).toBe("PROD");
        expect(process.env.AUTH_JWT_SECRET).toBe("configured-secret");
        expect(process.env.ACTIVE_KEY_ID).toBe("configured-key");
        expect(process.env.APP_MASTER_KEYS).toBe("configured-keys");
        process.env.AUTH_JWT_SECRET = "changed";
        restore();
        expect(keys.map(key => process.env[key])).toEqual(["LOCAL", "configured-secret", "configured-key", "configured-keys"]);
    });
});
