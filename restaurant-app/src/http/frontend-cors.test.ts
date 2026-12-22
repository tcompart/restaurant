import express from "express";
import request from "supertest";
import {frontendCors} from "./frontend-cors";

describe("frontend CORS", () => {
    const app = express();
    app.use(frontendCors);
    app.post("/auth/register", (_req, res) => res.sendStatus(201));
    const previousNodeEnv = process.env.NODE_ENV;

    afterEach(() => {
        process.env.NODE_ENV = previousNodeEnv;
    });

    test("allows preflight and requests from the local frontend", async () => {
        process.env.NODE_ENV = "LOCAL";
        const preflight = await request(app).options("/auth/register")
            .set("Origin", "http://localhost:3000")
            .set("Access-Control-Request-Method", "POST")
            .set("Access-Control-Request-Headers", "content-type");
        expect(preflight.status).toBe(204);
        expect(preflight.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
        expect(preflight.headers["access-control-allow-headers"]).toContain("Content-Type");
        const result = await request(app).post("/auth/register").set("Origin", "http://localhost:3000");
        expect(result.status).toBe(201);
        expect(result.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    });

    test("allows preflight and requests from the production frontend", async () => {
        process.env.NODE_ENV = "PROD";
        const preflight = await request(app).options("/auth/register")
            .set("Origin", "https://app.nicoco.de")
            .set("Access-Control-Request-Method", "POST")
            .set("Access-Control-Request-Headers", "content-type");
        expect(preflight.status).toBe(204);
        expect(preflight.headers["access-control-allow-origin"]).toBe("https://app.nicoco.de");
        expect(preflight.headers["access-control-allow-headers"]).toContain("Content-Type");
        const result = await request(app).post("/auth/register").set("Origin", "https://app.nicoco.de");
        expect(result.headers["access-control-allow-origin"]).toBe("https://app.nicoco.de");
    });

    test("allows authenticated PATCH requests from the frontend", async () => {
        process.env.NODE_ENV = "PROD";
        const preflight = await request(app).options("/reservations/id/status")
            .set("Origin", "https://app.nicoco.de")
            .set("Access-Control-Request-Method", "PATCH")
            .set("Access-Control-Request-Headers", "authorization,content-type");
        expect(preflight.status).toBe(204);
        expect(preflight.headers["access-control-allow-methods"]).toContain("PATCH");
        expect(preflight.headers["access-control-allow-headers"]).toContain("Authorization");
    });

    test.each([
        ["LOCAL", "https://example.com"],
        ["LOCAL", "https://app.nicoco.de"],
        ["PROD", "http://localhost:3000"],
        ["PROD", "https://example.com"],
        ["PROD", "http://app.nicoco.de"]
    ])("does not allow origin %s / %s", async (environment, origin) => {
        process.env.NODE_ENV = environment;
        const result = await request(app).post("/auth/register").set("Origin", origin);
        expect(result.headers["access-control-allow-origin"]).toBeUndefined();
    });

    test("varies local responses by origin even when the origin is not allowed", async () => {
        process.env.NODE_ENV = "LOCAL";
        const result = await request(app).post("/auth/register").set("Origin", "https://example.com");
        expect(result.headers.vary).toContain("Origin");
    });
});
