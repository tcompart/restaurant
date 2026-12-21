import express from "express";
import {randomBytes, randomUUID} from "node:crypto";
import request from "supertest";
import {getAuthController, registerRoute, completeRegistrationRoute} from "../auth.routes";
import {InMemoryAuthenticationRepository} from "../auth.repository";
import {createKeyRingFromEnv, createSecurityCodec} from "../encryption/security";

const mailpitTest = process.env.RUN_MAILPIT_INTEGRATION === "true" ? it : it.skip;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

mailpitTest("registers through SMTP and completes registration with the email link", async () => {
    const previousEnv = process.env;
    process.env = {
        ...previousEnv,
        NODE_ENV: "LOCAL",
        EMAIL_PROVIDER: "mailpit",
        VERIFICATION_PAGE_URL: "http://localhost:3000/verifizierung/"
    };
    try {
        const codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${randomBytes(32).toString("base64url")}`
        }));
        const controller = getAuthController(
            new InMemoryAuthenticationRepository(), codec, randomBytes(32).toString("base64url")
        );
        const app = express();
        app.use(express.json());
        app.post("/auth/register", registerRoute(() => controller));
        app.post("/auth/verify", completeRegistrationRoute(() => controller));
        const email = `test-${randomUUID()}@example.test`;

        const registration = await request(app).post("/auth/register").send({name: "Test", email});
        expect(registration.status).toBe(201);
        expect(registration.body).not.toHaveProperty("verificationToken");

        const search = await fetch(`http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
        expect(search.ok).toBe(true);
        const results: unknown = await search.json();
        if (!isRecord(results) || !Array.isArray(results.messages)) throw new Error("Invalid Mailpit search response");
        expect(results.messages).toHaveLength(1);
        const match: unknown = results.messages[0];
        if (!isRecord(match) || typeof match.ID !== "string") throw new Error("Missing Mailpit message ID");
        const response = await fetch(`http://127.0.0.1:8025/api/v1/message/${match.ID}`);
        expect(response.ok).toBe(true);
        const message: unknown = await response.json();
        if (!isRecord(message) || typeof message.Text !== "string" || typeof message.HTML !== "string") {
            throw new Error("Invalid Mailpit message");
        }
        const link = message.Text.match(/http:\/\/\S+/)?.[0];
        if (!link) throw new Error("Mailpit email did not contain a verification link");
        const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
        expect(token).toEqual(expect.any(String));
        expect(message.HTML).toContain(link);

        const verification = await request(app).post("/auth/verify").send({
            verificationToken: token,
            phone: "+491234567890",
            password: "integration-test-password"
        });
        expect(verification.status).toBe(200);
        expect(verification.body.user.name).toBe("Test");
        expect(verification.body.token).toEqual(expect.any(String));
    } finally {
        process.env = previousEnv;
    }
});
