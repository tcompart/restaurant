import {
    getAuthDatabaseUrl,
    getDatabaseUrl,
    getPort,
    getReservationDatabaseUrl,
    getStorageProvider,
    isProduction,
    usesPostgresStorage
} from "./environment";

describe("environment", () => {
    test.each([
        ["PROD", true],
        ["prod", true],
        [" Prod ", true],
        ["LOCAL", false],
        ["test", false],
        [undefined, false]
    ])("NODE_ENV %p is production: %p", (nodeEnv, expected) => {
        expect(isProduction({NODE_ENV: nodeEnv})).toBe(expected);
    });

    test("uses port 3000 unless PORT is set", () => {
        expect(getPort({})).toBe("3000");
        expect(getPort({PORT: " "})).toBe("3000");
        expect(getPort({PORT: "8080"})).toBe("8080");
    });

    test("uses DATABASE_URL when it is set", () => {
        expect(getDatabaseUrl("fallback", {NODE_ENV: "PROD", DATABASE_URL: "postgresql://db/restaurant"}))
            .toBe("postgresql://db/restaurant");
    });

    test("falls back outside of PROD only", () => {
        expect(getDatabaseUrl("fallback", {NODE_ENV: "LOCAL"})).toBe("fallback");
        expect(() => getDatabaseUrl("fallback", {NODE_ENV: "PROD"}))
            .toThrow("DATABASE_URL must be set when NODE_ENV is PROD");
        expect(() => getDatabaseUrl("fallback", {NODE_ENV: "PROD", DATABASE_URL: " "}))
            .toThrow("DATABASE_URL must be set when NODE_ENV is PROD");
    });
});

describe("role database urls", () => {
    it("reads the role urls and falls back outside PROD", () => {
        expect(getReservationDatabaseUrl("fb", {NODE_ENV: "PROD", RESERVATION_DATABASE_URL: "postgresql://r"})).toBe("postgresql://r");
        expect(getAuthDatabaseUrl("fb", {NODE_ENV: "PROD", AUTH_DATABASE_URL: "postgresql://a"})).toBe("postgresql://a");
        expect(getReservationDatabaseUrl("fb", {NODE_ENV: "LOCAL"})).toBe("fb");
        expect(getAuthDatabaseUrl("fb", {NODE_ENV: "LOCAL"})).toBe("fb");
    });

    it("requires the role urls in PROD", () => {
        expect(() => getReservationDatabaseUrl("fb", {NODE_ENV: "PROD"})).toThrow("RESERVATION_DATABASE_URL must be set when NODE_ENV is PROD");
        expect(() => getAuthDatabaseUrl("fb", {NODE_ENV: "PROD", AUTH_DATABASE_URL: " "})).toThrow("AUTH_DATABASE_URL must be set when NODE_ENV is PROD");
    });
});

describe("storage provider", () => {
    it("defaults to memory outside PROD and allows switching to postgres", () => {
        expect(getStorageProvider({NODE_ENV: "LOCAL"})).toBe("memory");
        expect(getStorageProvider({NODE_ENV: "LOCAL", STORAGE_PROVIDER: "memory"})).toBe("memory");
        expect(getStorageProvider({NODE_ENV: "LOCAL", STORAGE_PROVIDER: " Postgres "})).toBe("postgres");
        expect(usesPostgresStorage({NODE_ENV: "LOCAL", STORAGE_PROVIDER: "postgres"})).toBe(true);
    });

    it("always uses postgres in PROD regardless of STORAGE_PROVIDER", () => {
        expect(getStorageProvider({NODE_ENV: "PROD"})).toBe("postgres");
        expect(getStorageProvider({NODE_ENV: "PROD", STORAGE_PROVIDER: "memory"})).toBe("postgres");
    });

    it("rejects unknown STORAGE_PROVIDER values outside PROD", () => {
        expect(() => getStorageProvider({NODE_ENV: "LOCAL", STORAGE_PROVIDER: "sqlite"}))
            .toThrow("Unknown STORAGE_PROVIDER: sqlite");
    });
});
