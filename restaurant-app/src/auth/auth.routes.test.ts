import express from "express";
import request from "supertest";
import {randomBytes} from "node:crypto";
import {AuthController} from "./auth.controller";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {AuthService} from "./auth.service";
import {createKeyRingFromEnv, createSecurityCodec} from "./security";
import {completeRegistrationRoute, loginRoute, registerRoute, verifyTokenRoute} from "./auth.routes";

describe("authentication routes", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const masterKey = randomBytes(32).toString("base64url");
    let app: express.Express;

    beforeEach(() => {
        const codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${masterKey}`
        }));
        const controller = new AuthController(
            new AuthService(new InMemoryAuthenticationRepository(), codec, jwtSecret)
        );
        app = express();
        app.use(express.json());
        app.post("/auth/register", registerRoute(() => controller));
        app.post("/auth/verify", completeRegistrationRoute(() => controller));
        app.post("/auth/login", loginRoute(() => controller));
        app.get("/auth/verify", verifyTokenRoute(() => controller));
    });

    it("registers a pending user, verifies the email, sets credentials, and authenticates", async () => {
        const registration = {name: "Alex Example", email: "alex@example.com"};
        const registerResponse = await request(app).post("/auth/register").send(registration);

        expect(registerResponse.status).toBe(201);
        expect(registerResponse.body.user).toMatchObject({
            id: expect.any(String),
            name: "Alex Example",
            roles: ["USER"],
            is_verified: false
        });
        expect(registerResponse.body.user).not.toHaveProperty("passwordHash");
        expect(registerResponse.body.user).not.toHaveProperty("emailEnc");
        expect(registerResponse.body.verificationToken).toEqual(expect.any(String));

        const loginBeforeVerification = await request(app).post("/auth/login").send({
            email: registration.email,
            password: "A-secure-test-password"
        });
        expect(loginBeforeVerification.status).toBe(401);

        const completionResponse = await request(app).post("/auth/verify").send({
            verificationToken: registerResponse.body.verificationToken,
            phone: "+15551234567",
            password: "A-secure-test-password"
        });
        expect(completionResponse.status).toBe(200);
        expect(completionResponse.body.token).toEqual(expect.any(String));
        expect(completionResponse.body.user).toEqual({
            id: registerResponse.body.user.id,
            name: "Alex Example",
            roles: ["USER"]
        });
        expect(completionResponse.body.user).not.toHaveProperty("phoneEnc");
        expect(completionResponse.body.user).not.toHaveProperty("passwordHash");

        const loginResponse = await request(app).post("/auth/login").send({
            email: registration.email,
            password: "A-secure-test-password"
        });
        expect(loginResponse.status).toBe(200);
        expect(loginResponse.body.token).toEqual(expect.any(String));

        const verifyResponse = await request(app)
            .get("/auth/verify")
            .set("Authorization", `Bearer ${completionResponse.body.token}`);
        expect(verifyResponse.status).toBe(200);
        expect(verifyResponse.body.user).toEqual(completionResponse.body.user);
    });

    it("rejects incomplete registration data and requests without a bearer token", async () => {
        const registrationResponse = await request(app)
            .post("/auth/register")
            .send({name: "Alex Example"});
        const completionResponse = await request(app)
            .post("/auth/verify")
            .send({verificationToken: "token", phone: "+15551234567"});
        const verifyResponse = await request(app).get("/auth/verify");

        expect(registrationResponse.status).toBe(400);
        expect(completionResponse.status).toBe(400);
        expect(verifyResponse.status).toBe(401);
    });
});
