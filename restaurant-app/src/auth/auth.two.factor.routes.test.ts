import express from "express";
import request from "supertest";
import {randomBytes} from "node:crypto";
import {AuthController} from "./auth.controller";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {AuthService} from "./auth.service";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {authenticate} from "./authenticate";
import {frontendCors} from "../http/frontend-cors";
import {MailMessage} from "./notifier/notifier.types";
import {
    completeLoginTwoFactorRoute,
    completeRegistrationRoute,
    confirmPasswordResetRoute,
    confirmPhoneVerificationRoute,
    confirmTotpSetupRoute,
    disableTwoFactorRoute,
    loginRoute,
    regenerateBackupCodesRoute,
    registerRoute,
    requestLoginSmsCodeRoute,
    requestPasswordResetRoute,
    requestPasswordResetSmsCodeRoute,
    requestPhoneVerificationRoute,
    requestTwoFactorSmsCodeRoute,
    resetPasswordWithTwoFactorRoute,
    startTotpSetupRoute,
    twoFactorStatusRoute
} from "./auth.routes";

describe("phone verification and two-factor routes", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const masterKey = randomBytes(32).toString("base64url");
    const password = "A-secure-test-password";
    let app: express.Express;
    let messages: MailMessage[];
    let sms: {to: string; text: string}[];

    beforeEach(() => {
        const codec = createSecurityCodec(createKeyRingFromEnv({ACTIVE_KEY_ID: "test", APP_MASTER_KEYS: `test:${masterKey}`} ));
        messages = [];
        sms = [];
        const delivery = (pageUrl: string) => () => ({
            pageUrl,
            notifier: {sendVerificationEmail: async (message: MailMessage) => { messages.push(message); }}
        });
        const controller = new AuthController(new AuthService(
            new InMemoryAuthenticationRepository(), codec, jwtSecret,
            delivery("http://localhost:3000/verifizierung/"), undefined,
            delivery("http://localhost:3000/passwort-zuruecksetzen/"),
            () => ({sendSms: async (to, text) => { sms.push({to, text}); }})
        ));
        const factory = () => controller;
        app = express();
        app.use(frontendCors);
        app.use(express.json());
        app.post("/auth/register", registerRoute(factory));
        app.post("/auth/verify", completeRegistrationRoute(factory));
        app.post("/auth/login", loginRoute(factory));
        app.post("/auth/password-reset", requestPasswordResetRoute(factory));
        app.post("/auth/password-reset/confirm", confirmPasswordResetRoute(factory));
        app.post("/auth/password-reset/2fa/sms", requestPasswordResetSmsCodeRoute(factory));
        app.post("/auth/password-reset/confirm/2fa", resetPasswordWithTwoFactorRoute(factory));
        app.post("/auth/login/2fa/sms", requestLoginSmsCodeRoute(factory));
        app.post("/auth/login/2fa", completeLoginTwoFactorRoute(factory));
        const auth = authenticate(token => controller.verifyToken(token));
        app.post("/auth/phone/verification", auth, requestPhoneVerificationRoute(factory));
        app.post("/auth/phone/verification/confirm", auth, confirmPhoneVerificationRoute(factory));
        app.get("/auth/2fa", auth, twoFactorStatusRoute(factory));
        app.post("/auth/2fa/totp/setup", auth, startTotpSetupRoute(factory));
        app.post("/auth/2fa/totp/confirm", auth, confirmTotpSetupRoute(factory));
        app.post("/auth/2fa/sms/code", auth, requestTwoFactorSmsCodeRoute(factory));
        app.delete("/auth/2fa", auth, disableTwoFactorRoute(factory));
        app.post("/auth/2fa/backup-codes", auth, regenerateBackupCodesRoute(factory));
    });

    function tokenOf(message: MailMessage | undefined): string {
        const link = message?.text.match(/http:\/\/\S+/)?.[0];
        if (!link) throw new Error("No link");
        return new URLSearchParams(new URL(link).hash.slice(1)).get("token")!;
    }

    async function signedInUser(): Promise<string> {
        await request(app).post("/auth/register").send({name: "Alex", email: "alex@example.com"});
        const response = await request(app).post("/auth/verify").send({
            verificationToken: tokenOf(messages.at(-1)), phone: "0170 1234567", password
        });
        return response.body.token;
    }

    function smsCode(): string {
        return sms.at(-1)!.text.match(/\d{6}/)![0];
    }

    it("requires authentication for phone verification", async () => {
        expect((await request(app).post("/auth/phone/verification")).status).toBe(401);
        expect((await request(app).post("/auth/phone/verification/confirm").send({code: "123456"})).status).toBe(401);
        expect((await request(app).get("/auth/2fa")).status).toBe(401);
    });

    it("verifies the phone number and then requires a second factor at login", async () => {
        const token = await signedInUser();
        const auth = {Authorization: `Bearer ${token}`};

        expect((await request(app).get("/auth/2fa").set(auth)).body).toEqual({
            phoneVerified: false, totpEnabled: false, smsEnabled: false, twoFactorEnabled: false, backupCodesRemaining: 0
        });
        expect((await request(app).post("/auth/phone/verification").set(auth)).status).toBe(202);
        expect((await request(app).post("/auth/phone/verification").set(auth)).status).toBe(429);
        expect((await request(app).post("/auth/phone/verification/confirm").set(auth).send({})).status).toBe(400);
        expect((await request(app).post("/auth/phone/verification/confirm").set(auth).send({code: "000001"})).status).toBe(401);

        const confirmed = await request(app).post("/auth/phone/verification/confirm").set(auth).send({code: smsCode()});
        expect(confirmed.status).toBe(200);
        expect(confirmed.body.phoneVerified).toBe(true);
        expect(confirmed.body.backupCodes).toHaveLength(10);
        expect((await request(app).get("/auth/2fa").set(auth)).body).toMatchObject({phoneVerified: true, smsEnabled: true});

        const login = await request(app).post("/auth/login").send({email: "alex@example.com", password});
        expect(login.status).toBe(200);
        expect(login.body).toMatchObject({twoFactorRequired: true, methods: ["sms", "backup"]});
        expect(login.body.token).toBeUndefined();

        expect((await request(app).post("/auth/login/2fa/sms").send({})).status).toBe(400);
        expect((await request(app).post("/auth/login/2fa/sms").send({challengeToken: login.body.challengeToken})).status).toBe(202);
        expect((await request(app).post("/auth/login/2fa").send({challengeToken: login.body.challengeToken})).status).toBe(400);
        const completed = await request(app).post("/auth/login/2fa")
            .send({challengeToken: login.body.challengeToken, code: smsCode()});
        expect(completed.status).toBe(200);
        expect(completed.body.token).toEqual(expect.any(String));
    });

    it("starts and confirms TOTP setup and validates disable requests", async () => {
        const token = await signedInUser();
        const auth = {Authorization: `Bearer ${token}`};
        const setup = await request(app).post("/auth/2fa/totp/setup").set(auth);
        expect(setup.status).toBe(200);
        expect(setup.body.secret).toEqual(expect.any(String));
        expect((await request(app).post("/auth/2fa/totp/confirm").set(auth).send({})).status).toBe(400);
        expect((await request(app).post("/auth/2fa/totp/confirm").set(auth).send({code: "000000"})).status).toBe(401);
        expect((await request(app).delete("/auth/2fa").set(auth).send({password})).status).toBe(400);
        expect((await request(app).post("/auth/2fa/backup-codes").set(auth).send({password, code: "x"})).status).toBe(401);
    });

    it("rejects incomplete two-factor reset requests", async () => {
        expect((await request(app).post("/auth/password-reset/2fa/sms").send({challengeToken: "x"})).status).toBe(400);
        expect((await request(app).post("/auth/password-reset/confirm/2fa").send({challengeToken: "x"})).status).toBe(400);
        expect((await request(app).post("/auth/login/2fa").send({challengeToken: "x", code: "123456"})).status).toBe(401);
    });
    describe("rate limit responses", () => {
        const start = new Date("2030-01-01T12:00:00Z").getTime();
        const origin = "http://localhost:3000";
        const previousNodeEnv = process.env.NODE_ENV;

        beforeEach(() => {
            process.env.NODE_ENV = "LOCAL";
            jest.useFakeTimers({
                now: start,
                doNotFake: [
                    "hrtime", "nextTick", "performance", "queueMicrotask",
                    "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback",
                    "setImmediate", "clearImmediate", "setInterval", "clearInterval", "setTimeout", "clearTimeout"
                ]
            });
        });

        afterEach(() => {
            jest.useRealTimers();
            process.env.NODE_ENV = previousNodeEnv;
        });

        const at = (ms: number) => jest.setSystemTime(start + ms);

        function post(path: string, body: object = {}, token?: string) {
            const req = request(app).post(path).set("Origin", origin);
            if (token) req.set("Authorization", `Bearer ${token}`);
            return req.send(body);
        }

        function expectLimited(response: request.Response, seconds: number) {
            expect(response.status).toBe(429);
            expect(response.headers["retry-after"]).toBe(String(seconds));
            expect(response.headers["access-control-expose-headers"]).toContain("Retry-After");
        }

        async function verifiedUser(): Promise<string> {
            const token = await signedInUser();
            expect((await post("/auth/phone/verification", {}, token)).status).toBe(202);
            expect((await post("/auth/phone/verification/confirm", {code: smsCode()}, token)).status).toBe(200);
            return token;
        }

        async function resetToken(): Promise<string> {
            await post("/auth/password-reset", {email: "alex@example.com"});
            return tokenOf(messages.at(-1));
        }

        it("returns the remaining cooldown in seconds for every SMS purpose", async () => {
            const token = await signedInUser();
            expect((await post("/auth/phone/verification", {}, token)).status).toBe(202);
            at(20_500);
            expectLimited(await post("/auth/phone/verification", {}, token), 40);
            expect((await post("/auth/phone/verification/confirm", {code: smsCode()}, token)).status).toBe(200);

            const login = await post("/auth/login", {email: "alex@example.com", password});
            expect((await post("/auth/login/2fa/sms", {challengeToken: login.body.challengeToken})).status).toBe(202);
            const reset = await resetToken();
            const resetChallenge = await post("/auth/password-reset/confirm", {resetToken: reset, password: "Another-secure-password"});
            const resetBody = {challengeToken: resetChallenge.body.challengeToken, resetToken: reset};
            expect((await post("/auth/password-reset/2fa/sms", resetBody)).status).toBe(202);

            at(79_500);
            expectLimited(await post("/auth/login/2fa/sms", {challengeToken: login.body.challengeToken}), 1);
            expectLimited(await post("/auth/2fa/sms/code", {}, token), 1);
            expectLimited(await post("/auth/password-reset/2fa/sms", resetBody), 1);
            expect(sms).toHaveLength(3);
        });

        it("returns the remaining hourly window in seconds when the SMS cap is reached", async () => {
            const token = await verifiedUser();
            const login = await post("/auth/login", {email: "alex@example.com", password});
            expect((await post("/auth/login/2fa/sms", {challengeToken: login.body.challengeToken})).status).toBe(202);
            for (const ms of [60_000, 120_000, 180_000]) {
                at(ms);
                expect((await post("/auth/2fa/sms/code", {}, token)).status).toBe(202);
            }
            expect(sms).toHaveLength(5);

            at(240_500);
            expectLimited(await post("/auth/2fa/sms/code", {}, token), 3360);
            expectLimited(await post("/auth/login/2fa/sms", {challengeToken: login.body.challengeToken}), 3360);
            const reset = await resetToken();
            const challenge = await post("/auth/password-reset/confirm", {resetToken: reset, password: "Another-secure-password"});
            expectLimited(await post("/auth/password-reset/2fa/sms", {
                challengeToken: challenge.body.challengeToken, resetToken: reset
            }), 3360);
            expect(sms).toHaveLength(5);
        });

        it("returns the time until the first login challenge expires", async () => {
            await verifiedUser();
            for (let index = 0; index < 5; index++) {
                at(index * 10_000);
                expect((await post("/auth/login", {email: "alex@example.com", password})).status).toBe(200);
            }
            at(50_500);
            expectLimited(await post("/auth/login", {email: "alex@example.com", password}), 250);
            at(300_000);
            expect((await post("/auth/login", {email: "alex@example.com", password})).status).toBe(200);
        });

        it("returns the time until the first password reset challenge expires", async () => {
            await verifiedUser();
            const reset = await resetToken();
            const body = {resetToken: reset, password: "Another-secure-password"};
            for (let index = 0; index < 5; index++) {
                at(index * 10_000);
                expect((await post("/auth/password-reset/confirm", body)).status).toBe(200);
            }
            at(50_500);
            expectLimited(await post("/auth/password-reset/confirm", body), 250);
            at(300_000);
            expect((await post("/auth/password-reset/confirm", body)).status).toBe(200);
        });
    });

});
