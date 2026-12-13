import {getDatabaseUrl, getPort, isProduction} from "./environment";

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
