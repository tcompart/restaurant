import express from "express";
import request from "supertest";
import {randomBytes} from "node:crypto";
import {AuthController} from "./auth.controller";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {AuthService} from "./auth.service";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {completeRegistrationRoute, getAuthController, loginRoute, registerRoute, verifyTokenRoute} from "./auth.routes";
import {MailMessage} from "./notifier/notifier.types";

describe("authentication routes", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const masterKey = randomBytes(32).toString("base64url");
    let app: express.Express;
    let messages: MailMessage[];

    beforeEach(() => {
        const codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${masterKey}`
        }));
        messages = [];
        const controller = new AuthController(new AuthService(new InMemoryAuthenticationRepository(), codec, jwtSecret, () => ({
            pageUrl: "http://localhost:3000/verifizierung/",
            notifier: {sendVerificationEmail: async message => { messages.push(message); }}
        })));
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
        expect(registerResponse.body).not.toHaveProperty("verificationToken");
        const link = messages[0]?.text.match(/http:\/\/\S+/)?.[0];
        if (!link) throw new Error("No verification link received");
        const verificationToken = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
        expect(verificationToken).toEqual(expect.any(String));

        const loginBeforeVerification = await request(app).post("/auth/login").send({
            email: registration.email,
            password: "A-secure-test-password"
        });
        expect(loginBeforeVerification.status).toBe(401);

        const completionResponse = await request(app).post("/auth/verify").send({
            verificationToken,
            phone: "+491701234567",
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
            .send({verificationToken: "token", phone: "+491701234567"});
        const verifyResponse = await request(app).get("/auth/verify");

        expect(registrationResponse.status).toBe(400);
        expect(completionResponse.status).toBe(400);
        expect(verifyResponse.status).toBe(401);
    });

    it.each([
        ["LOCAL", "http://localhost:3000/verifizierung/"],
        ["PROD", "https://app.nicoco.de/verifizierung/"]
    ])("sends a MailerSend message through the %s application wiring", async (environment, pageUrl) => {
        const previousEnv = process.env;
        const codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${masterKey}`
        }));
        process.env = {
            ...previousEnv,
            NODE_ENV: environment,
            EMAIL_PROVIDER: environment === "PROD" ? "mailpit" : "mailersend",
            MAILERSEND_API_TOKEN: "test-token",
            MAILERSEND_FROM_EMAIL: "ignored@example.com",
            MAILERSEND_FROM_NAME: "Ignored",
            VERIFICATION_PAGE_URL: "http://localhost:3000/verifizierung/"
        };
        const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, {status: 202}));
        try {
            const controller = getAuthController(new InMemoryAuthenticationRepository(), codec, jwtSecret);
            const appWithMailer = express();
            appWithMailer.use(express.json());
            appWithMailer.post("/auth/register", registerRoute(() => controller));
            const response = await request(appWithMailer).post("/auth/register")
                .send({name: "Alex Example", email: "alex@example.com"});
            expect(response.status).toBe(201);
            expect(response.body).not.toHaveProperty("verificationToken");
            const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
            expect(payload.to).toEqual([{email: "alex@example.com"}]);
            expect(payload.from).toEqual({
                email: "noreply@test-51ndgwveow5lzqx8.mlsender.net",
                name: "Restaurant"
            });
            const link = payload.text.match(/https?:\/\/\S+/)?.[0];
            expect(link).toContain(`${pageUrl}#token=`);
            const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
            expect(token).toEqual(expect.any(String));
            await expect(controller.completeRegistration({
                verificationToken: token!,
                phone: "+491701234567",
                password: "A-secure-test-password"
            })).resolves.toMatchObject({user: {name: "Alex Example"}});
        } finally {
            fetchMock.mockRestore();
            process.env = previousEnv;
        }
    });

    it("rejects production registration before saving when MailerSend is not configured", async () => {
        const previousEnv = process.env;
        const repository = new InMemoryAuthenticationRepository();
        const codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${masterKey}`
        }));
        process.env = {...previousEnv, NODE_ENV: "PROD", MAILERSEND_API_TOKEN: ""};
        try {
            const controller = getAuthController(repository, codec, jwtSecret);
            const productionApp = express();
            productionApp.use(express.json());
            productionApp.post("/auth/register", registerRoute(() => controller));
            const response = await request(productionApp).post("/auth/register")
                .send({name: "Alex Example", email: "alex@example.com"});
            expect(response.status).toBe(503);
            await expect(repository.findByEmailHashes(codec.emailHashCandidates("alex@example.com")))
                .resolves.toBeUndefined();
        } finally {
            process.env = previousEnv;
        }
    });
});
