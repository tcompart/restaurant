import {After, Before, Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import request from "supertest";
import {PrismaClient} from "@prisma/client";
import app from "../../src/app";
import * as serviceInjection from "../../src/bootstrap/service-injection";
import {closeDatabaseConnections, getSecurityCodec} from "../../src/bootstrap/service-injection";
import {createAuthPrismaClient} from "../../src/prisma/client";
import {MailMessage} from "../../src/auth/notifier/notifier.types";

const TEST_JWT_SECRET = "bdd-test-jwt-secret-with-at-least-32-bytes";
const TEST_MASTER_KEYS = `bdd:${Buffer.alloc(32, 7).toString("base64url")}`;
const RESET_PAGE_URL = "http://localhost:3000/passwort-zuruecksetzen/";

type PasswordResetScenario = {
    authPrisma: PrismaClient;
    previousEnv: Record<string, string | undefined>;
    originalDelivery: typeof serviceInjection.getPasswordResetDelivery;
    messages: MailMessage[];
    requestStatus?: number;
    resetStatus?: number;
};

const scenarios = new WeakMap<World, PasswordResetScenario>();

function state(world: World): PasswordResetScenario {
    const scenario = scenarios.get(world);
    assert.ok(scenario, "The password reset scenario must be initialized first");
    return scenario;
}

function resetTokenOf(message: MailMessage | undefined): string {
    const link = message?.text.match(/https?:\/\/\S+/)?.[0];
    assert.ok(link, "The reset email must contain a link");
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
    assert.ok(token, "The reset link must contain a token");
    return token;
}

async function setPassword(world: World, token: string, password: string): Promise<void> {
    const response = await request(app)
        .post("/auth/password-reset/confirm")
        .send({resetToken: token, password});
    state(world).resetStatus = response.status;
}

Before({tags: "@password-reset-api"}, function (this: World) {
    const previousEnv = {
        NODE_ENV: process.env.NODE_ENV,
        AUTH_JWT_SECRET: process.env.AUTH_JWT_SECRET,
        ACTIVE_KEY_ID: process.env.ACTIVE_KEY_ID,
        APP_MASTER_KEYS: process.env.APP_MASTER_KEYS
    };
    process.env.NODE_ENV = "PROD";
    process.env.AUTH_JWT_SECRET ??= TEST_JWT_SECRET;
    process.env.ACTIVE_KEY_ID ??= "bdd";
    process.env.APP_MASTER_KEYS ??= TEST_MASTER_KEYS;

    const messages: MailMessage[] = [];
    const originalDelivery = serviceInjection.getPasswordResetDelivery;
    Object.assign(serviceInjection, {
        getPasswordResetDelivery: () => ({
            pageUrl: RESET_PAGE_URL,
            notifier: {sendVerificationEmail: async (message: MailMessage) => { messages.push(message); }}
        })
    });
    scenarios.set(this, {authPrisma: createAuthPrismaClient(), previousEnv, originalDelivery, messages});
});

After({tags: "@password-reset-api"}, async function (this: World) {
    const scenario = state(this);
    Object.assign(serviceInjection, {getPasswordResetDelivery: scenario.originalDelivery});
    for (const [key, value] of Object.entries(scenario.previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    await closeDatabaseConnections();
    await scenario.authPrisma.$disconnect();
});

Given("a verified account for {string} with password {string}", async function (this: World, email: string, password: string) {
    const codec = getSecurityCodec();
    const authPrisma = state(this).authPrisma;
    await authPrisma.user.deleteMany({where: {emailHash: {in: codec.emailHashCandidates(email)}}});
    await authPrisma.user.deleteMany({where: {phoneHash: codec.phoneHash("+491700000099")}});
    await authPrisma.user.create({
        data: {
            name: "Anna",
            emailEnc: codec.emailEnc(email),
            emailHash: codec.emailHash(email),
            phoneEnc: codec.phoneEnc("+491700000099"),
            phoneHash: codec.phoneHash("+491700000099"),
            passwordHash: await codec.passwordHash(password),
            is_verified: true,
            is_email_verified: true,
            roles: ["USER"]
        }
    });
});

When("a password reset is requested for {string}", async function (this: World, email: string) {
    const response = await request(app).post("/auth/password-reset").send({email});
    state(this).requestStatus = response.status;
});

Then("the reset request is accepted", function (this: World) {
    assert.equal(state(this).requestStatus, 202);
});

Then("a reset link is sent to {string}", function (this: World, email: string) {
    const messages = state(this).messages;
    assert.equal(messages.length, 1);
    assert.equal(messages[0]!.toEmail, email);
    assert.ok(messages[0]!.text.includes(`${RESET_PAGE_URL}#token=`));
});

Then("no reset link is sent", function (this: World) {
    assert.equal(state(this).messages.length, 0);
});

When("the new password {string} is set with the reset link", async function (this: World, password: string) {
    await setPassword(this, resetTokenOf(state(this).messages.at(-1)), password);
});

When("the new password {string} is set with the first reset link", async function (this: World, password: string) {
    await setPassword(this, resetTokenOf(state(this).messages[0]), password);
});

Then("the password is changed", function (this: World) {
    assert.equal(state(this).resetStatus, 204);
});

Then("the reset link is rejected with status {int}", function (this: World, status: number) {
    assert.equal(state(this).resetStatus, status);
});

Then("{string} can log in with {string}", async function (this: World, email: string, password: string) {
    const response = await request(app).post("/auth/login").send({email, password});
    assert.equal(response.status, 200);
});

Then("{string} cannot log in with {string}", async function (this: World, email: string, password: string) {
    const response = await request(app).post("/auth/login").send({email, password});
    assert.equal(response.status, 401);
});
