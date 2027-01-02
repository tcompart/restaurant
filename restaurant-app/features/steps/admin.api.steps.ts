import {After, Before, Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import jwt from "jsonwebtoken";
import request from "supertest";
import {PrismaClient} from "@prisma/client";
import app from "../../src/app";
import {
    closeDatabaseConnections,
    getAdminSetupStore,
    getSecurityCodec
} from "../../src/bootstrap/service-injection";
import {createAuthPrismaClient, createPrismaClient} from "../../src/prisma/client";
import {ManagedUser, UserRole} from "../../src/auth/user";

const TEST_JWT_SECRET = "bdd-test-jwt-secret-with-at-least-32-bytes";
const TEST_MASTER_KEYS = `bdd:${Buffer.alloc(32, 7).toString("base64url")}`;
const TEST_PASSWORD = "StrongPassword123!";
const SETUP_PAGE_URL = "http://localhost:3000/admin-setup/";

type TestUserRecord = {
    id: string;
    name: string;
    email: string;
    token: string;
};

type AdminApiScenario = {
    authPrisma: PrismaClient;
    previousEnv: Record<string, string | undefined>;
    users: Map<string, TestUserRecord>;
    listedUsers: ManagedUser[];
    lastStatus?: number;
    updatedUser?: ManagedUser;
};

const scenarios = new WeakMap<World, AdminApiScenario>();

function state(world: World): AdminApiScenario {
    const scenario = scenarios.get(world);
    assert.ok(scenario, "The admin API scenario must be initialized first");
    return scenario;
}

function userOf(world: World, name: string): TestUserRecord {
    const user = state(world).users.get(name);
    assert.ok(user, `User ${name} must exist first`);
    return user;
}

function signToken(userId: string, roles: UserRole[]): string {
    return jwt.sign(
        {roles},
        process.env.AUTH_JWT_SECRET!,
        {
            algorithm: "HS256",
            audience: "restaurant-app-api",
            expiresIn: 3600,
            issuer: "restaurant-app",
            subject: userId
        }
    );
}

Before({tags: "@admin-api"}, function (this: World) {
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

    const authPrisma = createAuthPrismaClient();
    getAdminSetupStore().clear();
    scenarios.set(this, {authPrisma, previousEnv, users: new Map(), listedUsers: []});
});

After({tags: "@admin-api"}, async function (this: World) {
    const scenario = state(this);
    getAdminSetupStore().clear();
    for (const [key, value] of Object.entries(scenario.previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    await closeDatabaseConnections();
    await scenario.authPrisma.$disconnect();
});

Given("no admin exists in the auth database", async function (this: World) {
    const {authPrisma} = state(this);
    const users = await authPrisma.user.findMany({select: {id: true}});
    const userIds = users.map(user => user.id);
    const prisma = createPrismaClient();
    try {
        // Remove only the reservations of the users deleted below, together with their dependent rows.
        const reservation = {userId: {in: userIds}};
        await prisma.$transaction([
            prisma.reservationTaskTable.deleteMany({where: {task: {reservation}}}),
            prisma.reservationTask.deleteMany({where: {reservation}}),
            prisma.reservationTable.deleteMany({where: {reservation}}),
            prisma.reservation.deleteMany({where: reservation})
        ]);
    } finally {
        await prisma.$disconnect();
    }
    // Verification tokens and backup codes are deleted by cascade with their users.
    await authPrisma.user.deleteMany({where: {id: {in: userIds}}});
});

Given("a verified user {string} with email {string} exists", async function (this: World, name: string, email: string) {
    const scenario = state(this);
    const codec = getSecurityCodec();
    const index = scenario.users.size + 1;
    const phone = `+49170000000${index}`;
    const created = await scenario.authPrisma.user.create({
        data: {
            name,
            emailEnc: codec.emailEnc(email),
            emailHash: codec.emailHash(email),
            phoneEnc: codec.phoneEnc(phone),
            phoneHash: codec.phoneHash(phone),
            passwordHash: await codec.passwordHash(TEST_PASSWORD),
            is_verified: true,
            is_email_verified: true,
            roles: ["USER"]
        }
    });
    scenario.users.set(name, {
        id: created.id,
        name,
        email,
        token: signToken(created.id, ["USER"])
    });
});

When("{string} completes initial admin setup through the API", async function (this: World, name: string) {
    const user = userOf(this, name);
    const setupUrl = getAdminSetupStore().issue(SETUP_PAGE_URL);
    const setupToken = new URLSearchParams(new URL(setupUrl).hash.slice(1)).get("token");
    assert.ok(setupToken, "Setup token must be issued");

    const response = await request(app)
        .post("/auth/admin/setup/promote")
        .send({setupToken, email: user.email, password: TEST_PASSWORD})
        .expect(200);

    user.token = response.body.token;
});

When("{string} lists verified users through the admin API", async function (this: World, name: string) {
    const user = userOf(this, name);
    const response = await request(app)
        .get("/admin/users")
        .auth(user.token, {type: "bearer"});

    state(this).lastStatus = response.status;
    if (response.status === 200) {
        state(this).listedUsers = response.body.users;
    }
});

Then("the admin user list contains {string} with masked email {string}", function (this: World, name: string, maskedEmail: string) {
    assert.equal(state(this).lastStatus, 200);
    const match = state(this).listedUsers.find(user => user.name === name);
    assert.ok(match, `Expected user ${name} in admin list`);
    assert.equal(match.email, maskedEmail);
});

When("{string} assigns the {string} role to {string} through the admin API",
    async function (this: World, actorName: string, role: string, targetName: string) {
        const actor = userOf(this, actorName);
        const target = userOf(this, targetName);
        const response = await request(app)
            .patch(`/admin/users/${target.id}/roles`)
            .auth(actor.token, {type: "bearer"})
            .send({roles: ["USER", role]});

        state(this).lastStatus = response.status;
        if (response.status === 200) {
            state(this).updatedUser = response.body.user;
        }
    });

Then("{string} has the roles {string}", function (this: World, targetName: string, expectedRoles: string) {
    assert.equal(state(this).lastStatus, 200);
    const updated = state(this).updatedUser;
    assert.ok(updated, "Expected updated user in response");
    assert.equal(updated.name, targetName);
    assert.deepEqual(updated.roles, expectedRoles.split(",").map(role => role.trim()));
});

When("{string} attempts to remove the {string} role from {string} through the admin API",
    async function (this: World, actorName: string, _role: string, targetName: string) {
        const actor = userOf(this, actorName);
        const target = userOf(this, targetName);
        const response = await request(app)
            .patch(`/admin/users/${target.id}/roles`)
            .auth(actor.token, {type: "bearer"})
            .send({roles: ["USER"]});

        state(this).lastStatus = response.status;
    });

Then("the admin API rejects the request with status {int}", function (this: World, expectedStatus: number) {
    assert.equal(state(this).lastStatus, expectedStatus);
});
