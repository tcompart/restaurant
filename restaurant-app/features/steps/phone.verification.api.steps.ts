import {After, Before, Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import {randomInt, randomUUID} from "node:crypto";
import {mock} from "node:test";
import request from "supertest";
import {PrismaClient} from "@prisma/client";
import app from "../../src/app";
import {closeDatabaseConnections, getSecurityCodec} from "../../src/bootstrap/service-injection";
import {createAuthPrismaClient} from "../../src/prisma/client";

const TEST_JWT_SECRET = "bdd-test-jwt-secret-with-at-least-32-bytes";
const TEST_MASTER_KEYS = `bdd:${Buffer.alloc(32, 7).toString("base64url")}`;

type Sms = {to: string; text: string};

type Scenario = {
    authPrisma: PrismaClient;
    previousEnv: Record<string, string | undefined>;
    restoreNotificationMock: () => void;
    sms: Sms[];
    mailTexts: string[];
    token?: string;
    email?: string;
    status?: number;
    body?: any;
    challengeToken?: string;
    backupCodes: string[];
    usedBackupCode?: string;
    resetToken?: string;
    userId?: string;
    phone?: string;
    retryAfter?: string;
};

const scenarios = new WeakMap<World, Scenario>();

function state(world: World): Scenario {
    const scenario = scenarios.get(world);
    assert.ok(scenario, "The phone verification scenario must be initialized first");
    return scenario;
}

function lastSmsCode(world: World): string {
    const sms = state(world).sms.at(-1);
    assert.ok(sms, "An SMS must have been sent");
    const code = /\d{6}/.exec(sms.text)?.[0];
    assert.ok(code, "The SMS must contain a six-digit code");
    return code;
}

function resetTokenOf(message: string | undefined): string {
    assert.ok(message, "A reset email must have been sent");
    const link = /https?:\/\/\S+/.exec(message)?.[0];
    assert.ok(link, "The reset email must contain a link");
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
    assert.ok(token, "The reset link must contain a token");
    return token;
}

function mockNotificationDelivery(sms: Sms[], mailTexts: string[]): () => void {
    const captureNotification: typeof fetch = async (input, init) => {
        const outgoing = new Request(input, init);
        assert.equal(outgoing.method, "POST");
        const payload: unknown = await outgoing.json();
        assert.ok(payload && typeof payload === "object" && "text" in payload && typeof payload.text === "string");

        switch (outgoing.url) {
            case "https://gateway.seven.io/api/sms":
                assert.ok("to" in payload && typeof payload.to === "string");
                sms.push({to: payload.to, text: payload.text});
                return Response.json({success: "100"});
            case "https://api.mailersend.com/v1/email":
                mailTexts.push(payload.text);
                return new Response(null, {status: 202});
            default:
                throw new Error(`Unexpected notification endpoint: ${outgoing.url}`);
        }
    };
    const fetchMock = mock.method(globalThis, "fetch", captureNotification);
    return () => fetchMock.mock.restore();
}

async function login(world: World, password: string): Promise<void> {
    const scenario = state(world);
    const response = await request(app).post("/auth/login").send({email: scenario.email, password});
    scenario.status = response.status;
    scenario.body = response.body;
    scenario.challengeToken = response.body.challengeToken;
}

Before({tags: "@phone-verification-api"}, function (this: World) {
    const previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        AUTH_JWT_SECRET: process.env.AUTH_JWT_SECRET,
        ACTIVE_KEY_ID: process.env.ACTIVE_KEY_ID,
        APP_MASTER_KEYS: process.env.APP_MASTER_KEYS,
        SEVEN_IO_API_KEY: process.env.SEVEN_IO_API_KEY,
        MAILERSEND_API_TOKEN: process.env.MAILERSEND_API_TOKEN
    };
    process.env.NODE_ENV = "PROD";
    process.env.AUTH_JWT_SECRET ??= TEST_JWT_SECRET;
    process.env.ACTIVE_KEY_ID ??= "bdd";
    process.env.APP_MASTER_KEYS ??= TEST_MASTER_KEYS;
    process.env.SEVEN_IO_API_KEY = "bdd-sms-key";
    process.env.MAILERSEND_API_TOKEN = "bdd-email-token";

    const authPrisma = createAuthPrismaClient();
    const sms: Sms[] = [];
    const mailTexts: string[] = [];
    scenarios.set(this, {
        authPrisma, previousEnv, restoreNotificationMock: mockNotificationDelivery(sms, mailTexts),
        sms, mailTexts, backupCodes: []
    });
});

After({tags: "@phone-verification-api"}, async function (this: World) {
    const scenario = state(this);
    scenario.restoreNotificationMock();
    for (const [key, value] of Object.entries(scenario.previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    await closeDatabaseConnections();
    // Only the account this scenario created (and its cascading tokens, backup codes, and SMS sends).
    if (scenario.userId) {
        await scenario.authPrisma.user.deleteMany({where: {id: scenario.userId}});
    }
    await scenario.authPrisma.$disconnect();
});

Given("a signed-in account for {string} with password {string} and phone {string}",
    async function (this: World, email: string, password: string, phone: string) {
        const codec = getSecurityCodec();
        const scenario = state(this);
        // Unique per run, so the scenario never collides with or removes a pre-existing local account.
        const run = randomUUID().slice(0, 8);
        const [local, domain] = email.split("@");
        email = local + "+" + run + "@" + domain;
        phone = phone.replace(/\d{4}$/, "") + String(randomInt(0, 10_000)).padStart(4, "0");
        const created = await scenario.authPrisma.user.create({
            data: {
                name: "Ben",
                emailEnc: codec.emailEnc(email),
                emailHash: codec.emailHash(email),
                phoneEnc: codec.phoneEnc(phone),
                phoneHash: codec.phoneHash(phone),
                passwordHash: await codec.passwordHash(password),
                is_verified: true,
                is_email_verified: true,
                roles: ["USER"]
            }
        });
        scenario.userId = created.id;
        scenario.email = email;
        scenario.phone = phone;
        await login(this, password);
        assert.equal(scenario.status, 200);
        scenario.token = scenario.body.token;
    });

Given("the user has verified the phone number", async function (this: World) {
    const scenario = state(this);
    const requested = await request(app).post("/auth/phone/verification").set("Authorization", `Bearer ${scenario.token}`);
    assert.equal(requested.status, 202);
    const confirmed = await request(app).post("/auth/phone/verification/confirm")
        .set("Authorization", `Bearer ${scenario.token}`)
        .send({code: lastSmsCode(this)});
    assert.equal(confirmed.status, 200);
    scenario.backupCodes = confirmed.body.backupCodes ?? [];
});

When("the user requests a phone verification code", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/phone/verification").set("Authorization", `Bearer ${scenario.token}`);
    scenario.status = response.status;
});

Then("a verification code is sent by SMS to {string}", function (this: World, phone: string) {
    const scenario = state(this);
    assert.equal(scenario.status, 202);
    assert.equal(scenario.sms.length, 1);
    assert.equal(scenario.sms[0]!.to, (scenario.phone ?? phone).replace(/\s/g, "").replace(/^\+/, ""));
});

When("the user confirms the phone number with the SMS code", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/phone/verification/confirm")
        .set("Authorization", `Bearer ${scenario.token}`)
        .send({code: lastSmsCode(this)});
    scenario.status = response.status;
    scenario.body = response.body;
    scenario.backupCodes = response.body.backupCodes ?? [];
});

When("the user confirms the phone number with the code {string}", async function (this: World, code: string) {
    const scenario = state(this);
    const response = await request(app).post("/auth/phone/verification/confirm")
        .set("Authorization", `Bearer ${scenario.token}`)
        .send({code});
    scenario.status = response.status;
});

Then("the phone number is confirmed", function (this: World) {
    const scenario = state(this);
    assert.equal(scenario.status, 200);
    assert.equal(scenario.body.phoneVerified, true);
});

Then("backup codes are returned once", function (this: World) {
    assert.equal(state(this).backupCodes.length, 10);
});

Then("the phone confirmation is rejected with status {int}", function (this: World, status: number) {
    assert.equal(state(this).status, status);
});

When("the user logs in with {string}", async function (this: World, password: string) {
    await login(this, password);
});

Then("the login requires a second factor with methods {string}", function (this: World, methods: string) {
    const scenario = state(this);
    assert.equal(scenario.status, 200);
    assert.equal(scenario.body.twoFactorRequired, true);
    assert.equal(scenario.body.token, undefined);
    assert.deepEqual(scenario.body.methods, methods.split(","));
});

Then("logging in with {string} requires a second factor", async function (this: World, password: string) {
    await login(this, password);
    assert.equal(state(this).body.twoFactorRequired, true);
});

When("the user requests a login SMS code", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/login/2fa/sms").send({challengeToken: scenario.challengeToken});
    assert.equal(response.status, 202);
});

When("the user completes the login with the SMS code", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/login/2fa")
        .send({challengeToken: scenario.challengeToken, code: lastSmsCode(this)});
    scenario.status = response.status;
    scenario.body = response.body;
});

When("the user completes the login with method {string} and a backup code", async function (this: World, method: string) {
    const scenario = state(this);
    scenario.usedBackupCode = scenario.backupCodes[0];
    const response = await request(app).post("/auth/login/2fa")
        .send({challengeToken: scenario.challengeToken, method, code: scenario.usedBackupCode});
    scenario.status = response.status;
    scenario.body = response.body;
});

When("the user completes the login with method {string} and the same backup code", async function (this: World, method: string) {
    const scenario = state(this);
    const response = await request(app).post("/auth/login/2fa")
        .send({challengeToken: scenario.challengeToken, method, code: scenario.usedBackupCode});
    scenario.status = response.status;
});

Then("the login returns a login token", function (this: World) {
    const scenario = state(this);
    assert.equal(scenario.status, 200);
    assert.equal(typeof scenario.body.token, "string");
});

Then("the challenge token is rejected as a login token", async function (this: World) {
    const response = await request(app).get("/auth/verify")
        .set("Authorization", `Bearer ${state(this).challengeToken}`);
    assert.equal(response.status, 401);
});

Then("the second factor is rejected with status {int}", function (this: World, status: number) {
    assert.equal(state(this).status, status);
});

When("the user requests a password reset for {string}", async function (this: World, email: string) {
    const scenario = state(this);
    const response = await request(app).post("/auth/password-reset").send({email: scenario.email ?? email});
    assert.equal(response.status, 202);
    scenario.resetToken = resetTokenOf(scenario.mailTexts.at(-1));
});

When("the user sets the new password {string} with the reset link", async function (this: World, password: string) {
    const scenario = state(this);
    const response = await request(app).post("/auth/password-reset/confirm")
        .send({resetToken: scenario.resetToken, password});
    scenario.status = response.status;
    scenario.body = response.body;
    scenario.challengeToken = response.body.challengeToken;
});

Then("the password reset requires a second factor", function (this: World) {
    const scenario = state(this);
    assert.equal(scenario.status, 200);
    assert.equal(scenario.body.twoFactorRequired, true);
});

When("the user requests a password reset SMS code", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/password-reset/2fa/sms")
        .send({challengeToken: scenario.challengeToken, resetToken: scenario.resetToken});
    assert.equal(response.status, 202);
});

When("the new password {string} is confirmed with the reset SMS code", async function (this: World, password: string) {
    const scenario = state(this);
    const response = await request(app).post("/auth/password-reset/confirm/2fa").send({
        challengeToken: scenario.challengeToken,
        resetToken: scenario.resetToken,
        password,
        code: lastSmsCode(this)
    });
    scenario.status = response.status;
});

Then("the password reset is completed", function (this: World) {
    assert.equal(state(this).status, 204);
});

When("the user requests a login SMS code again", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/login/2fa/sms").send({challengeToken: scenario.challengeToken});
    scenario.status = response.status;
    scenario.retryAfter = response.headers["retry-after"];
});

When("the user requests a phone verification code again", async function (this: World) {
    const scenario = state(this);
    const response = await request(app).post("/auth/phone/verification").set("Authorization", `Bearer ${scenario.token}`);
    scenario.status = response.status;
    scenario.retryAfter = response.headers["retry-after"];
});

When("the user enters a wrong phone verification code {int} times", async function (this: World, times: number) {
    const scenario = state(this);
    const wrong = lastSmsCode(this) === "000000" ? "000001" : "000000";
    for (let attempt = 0; attempt < times; attempt++) {
        const response = await request(app).post("/auth/phone/verification/confirm")
            .set("Authorization", `Bearer ${scenario.token}`)
            .send({code: wrong});
        assert.equal(response.status, 401);
    }
});

Then("the SMS request is rejected with status {int} and a Retry-After header", function (this: World, status: number) {
    const scenario = state(this);
    assert.equal(scenario.status, status);
    const retryAfter = Number(scenario.retryAfter);
    assert.ok(Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 60, `Unexpected Retry-After: ${scenario.retryAfter}`);
});
