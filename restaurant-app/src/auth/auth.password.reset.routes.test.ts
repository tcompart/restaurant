import express from "express";
import request from "supertest";
import {randomBytes} from "node:crypto";
import {AuthController} from "./auth.controller";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {AuthService} from "./auth.service";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {
    completeRegistrationRoute,
    confirmPasswordResetRoute,
    getAuthController,
    loginRoute,
    registerRoute,
    requestPasswordResetRoute
} from "./auth.routes";
import {MailMessage} from "./notifier/notifier.types";

describe("password reset routes", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const masterKey = randomBytes(32).toString("base64url");
    const codec = createSecurityCodec(createKeyRingFromEnv({ACTIVE_KEY_ID: "test", APP_MASTER_KEYS: `test:${masterKey}`}));
    let app: express.Express;
    let messages: MailMessage[];

    function tokenOf(message: MailMessage | undefined): string {
        const link = message?.text.match(/https?:\/\/\S+/)?.[0];
        if (!link) throw new Error("Email did not contain a link");
        return new URLSearchParams(new URL(link).hash.slice(1)).get("token")!;
    }

    beforeEach(() => {
        messages = [];
        const delivery = (pageUrl: string) => () => ({
            pageUrl,
            notifier: {sendVerificationEmail: async (message: MailMessage) => { messages.push(message); }}
        });
        const controller = new AuthController(new AuthService(
            new InMemoryAuthenticationRepository(), codec, jwtSecret,
            delivery("http://localhost:3000/verifizierung/"),
            undefined,
            delivery("http://localhost:3000/passwort-zuruecksetzen/")
        ));
        app = express();
        app.use(express.json());
        app.post("/auth/register", registerRoute(() => controller));
        app.post("/auth/verify", completeRegistrationRoute(() => controller));
        app.post("/auth/login", loginRoute(() => controller));
        app.post("/auth/password-reset", requestPasswordResetRoute(() => controller));
        app.post("/auth/password-reset/confirm", confirmPasswordResetRoute(() => controller));
    });

    async function verifiedUser(email: string, password: string) {
        await request(app).post("/auth/register").send({name: "Alex", email});
        await request(app).post("/auth/verify").send({
            verificationToken: tokenOf(messages.at(-1)), phone: "+491701234567", password
        });
        messages.length = 0;
    }

    it("accepts a reset request, sets the new password and answers without content", async () => {
        await verifiedUser("alex@example.com", "Old-password-123");

        const requested = await request(app).post("/auth/password-reset").send({email: "alex@example.com"});
        const confirmed = await request(app).post("/auth/password-reset/confirm")
            .send({resetToken: tokenOf(messages[0]), password: "New-password-456"});
        const login = await request(app).post("/auth/login").send({email: "alex@example.com", password: "New-password-456"});

        expect(requested.status).toBe(202);
        expect(confirmed.status).toBe(204);
        expect(confirmed.text).toBe("");
        expect(login.status).toBe(200);
    });

    it("answers an unknown email exactly like a known one", async () => {
        await verifiedUser("alex@example.com", "Old-password-123");

        const known = await request(app).post("/auth/password-reset").send({email: "alex@example.com"});
        const unknown = await request(app).post("/auth/password-reset").send({email: "nobody@example.com"});

        expect(unknown.status).toBe(known.status);
        expect(unknown.body).toEqual(known.body);
        expect(messages).toHaveLength(1);
    });

    it("rejects an invalid reset token with 401", async () => {
        const response = await request(app).post("/auth/password-reset/confirm")
            .send({resetToken: "unknown", password: "New-password-456"});

        expect(response.status).toBe(401);
        expect(response.body).toEqual({message: "Invalid or expired token."});
    });

    it("rejects incomplete requests with 400", async () => {
        const requested = await request(app).post("/auth/password-reset").send({});
        const confirmed = await request(app).post("/auth/password-reset/confirm").send({resetToken: "token"});

        expect(requested.status).toBe(400);
        expect(confirmed.status).toBe(400);
    });

    it.each([
        ["LOCAL", "http://localhost:3000/passwort-zuruecksetzen/"],
        ["PROD", "https://app.nicoco.de/passwort-zuruecksetzen/"]
    ])("links the reset page of the %s application wiring", async (environment, pageUrl) => {
        const previousEnv = process.env;
        process.env = {
            ...previousEnv,
            NODE_ENV: environment,
            EMAIL_PROVIDER: "mailersend",
            MAILERSEND_API_TOKEN: "test-token",
            VERIFICATION_PAGE_URL: "http://localhost:3000/verifizierung/",
            PASSWORD_RESET_PAGE_URL: "http://localhost:3000/passwort-zuruecksetzen/"
        };
        const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, {status: 202}));
        try {
            const controller = getAuthController(new InMemoryAuthenticationRepository(), codec, jwtSecret);
            await controller.register({name: "Alex", email: "alex@example.com"});
            const registration = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
            await controller.completeRegistration({
                verificationToken: tokenOf(registration),
                phone: "+491701234567",
                password: "Old-password-123"
            });

            await controller.requestPasswordReset({email: "alex@example.com"});

            const reset = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
            expect(reset.subject).toBe("Passwort zurücksetzen");
            expect(reset.text).toContain(`${pageUrl}#token=`);
        } finally {
            fetchMock.mockRestore();
            process.env = previousEnv;
        }
    });

    it("rejects a reset request with 503 when email delivery is not configured", async () => {
        const previousEnv = process.env;
        process.env = {...previousEnv, NODE_ENV: "PROD", MAILERSEND_API_TOKEN: ""};
        try {
            const controller = getAuthController(new InMemoryAuthenticationRepository(), codec, jwtSecret);
            const productionApp = express();
            productionApp.use(express.json());
            productionApp.post("/auth/password-reset", requestPasswordResetRoute(() => controller));

            const response = await request(productionApp).post("/auth/password-reset").send({email: "alex@example.com"});

            expect(response.status).toBe(503);
        } finally {
            process.env = previousEnv;
        }
    });
});
