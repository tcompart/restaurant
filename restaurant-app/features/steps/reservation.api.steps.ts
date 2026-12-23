import {After, Before, Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import jwt from "jsonwebtoken";
import request from "supertest";
import {PrismaClient} from "@prisma/client";
import app from "../../src/app";
import {closeDatabaseConnections} from "../../src/bootstrap/service-injection";
import {createAuthPrismaClient, createPrismaClient} from "../../src/prisma/client";
import {DatabaseEventRepository} from "../../src/table/history/event.repository";
import {deleteAllTables, saveTable} from "../../src/table/table.test.fixture";
import {someUserId} from "../../src/auth/auth.test.fixture";
import {TableDto} from "../../src/table/table";

const TEST_JWT_SECRET = "bdd-test-jwt-secret-with-at-least-32-bytes";
const TEST_MASTER_KEYS = `bdd:${Buffer.alloc(32, 7).toString("base64url")}`;

type Booking = { status: number; id?: string };

type ApiScenario = {
    prisma: PrismaClient;
    previousEnv: Record<string, string | undefined>;
    token: string;
    bookings: Map<string, Booking>;
    calendar: string[];
    statusChanges: number[];
};

const scenarios = new WeakMap<World, ApiScenario>();

function state(world: World): ApiScenario {
    const scenario = scenarios.get(world);
    assert.ok(scenario, "The API scenario must be initialized first");
    return scenario;
}

function atTime(hours: number, minutes: number): string {
    return new Date(2030, 0, 15, hours, minutes, 0, 0).toISOString();
}

function reservationIdOf(world: World, guest: string): string {
    const id = state(world).bookings.get(guest)?.id;
    assert.ok(id, `${guest} must have an accepted booking`);
    return id;
}

async function seedAuthenticatedStaffUser(id: string): Promise<string> {
    const authPrisma = createAuthPrismaClient();
    try {
        await authPrisma.user.upsert({
            where: {id},
            update: {is_verified: true, is_email_verified: true, roles: ["USER", "STAFF"]},
            create: {
                id,
                name: "BDD Staff",
                emailEnc: `enc-${id}`,
                emailHash: `email-${id}`,
                phoneEnc: `enc-${id}`,
                phoneHash: `phone-${id}`,
                passwordHash: `pw-${id}`,
                is_verified: true,
                is_email_verified: true,
                roles: ["USER", "STAFF"]
            }
        });
    } finally {
        await authPrisma.$disconnect();
    }
    return jwt.sign(
        {roles: ["USER", "STAFF"]},
        process.env.AUTH_JWT_SECRET!,
        {
            algorithm: "HS256",
            audience: "restaurant-app-api",
            expiresIn: 3600,
            issuer: "restaurant-app",
            subject: id
        }
    );
}

Before({tags: "@api"}, async function (this: World) {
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

    const prisma = createPrismaClient();
    await prisma.reservation.deleteMany();
    await deleteAllTables(prisma);
    const token = await seedAuthenticatedStaffUser(someUserId);
    scenarios.set(this, {prisma, previousEnv, token, bookings: new Map(), calendar: [], statusChanges: []});
});

After({tags: "@api"}, async function (this: World) {
    const scenario = state(this);
    for (const [key, value] of Object.entries(scenario.previousEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    await closeDatabaseConnections();
    await scenario.prisma.$disconnect();
});

Given("the database contains only a {word} table for {int} people", async function (this: World, kind: string, capacity: number) {
    await saveTable(new DatabaseEventRepository(state(this).prisma), new TableDto({
        minCapacity: 1,
        maxCapacity: capacity,
        name: `API ${kind}`,
        communityTable: kind === "communal",
        shape: "square",
        isActive: true,
        setupStatus: "SET_UP"
    }));
});

When("{word} books a table for {int} people at {int}:{int} through the API",
    async function (this: World, guest: string, quantity: number, hours: number, minutes: number) {
        const response = await request(app)
            .post("/reservations")
            .auth(state(this).token, {type: "bearer"})
            .send({at: atTime(hours, minutes), userId: someUserId, quantity});
        state(this).bookings.set(guest, {status: response.status, id: response.body.id});
    });

Then("the booking of {word} is accepted", function (this: World, guest: string) {
    assert.equal(state(this).bookings.get(guest)?.status, 201);
});

Then("the booking of {word} is rejected", function (this: World, guest: string) {
    assert.equal(state(this).bookings.get(guest)?.status, 409);
});

When("{word} cancels the reservation through the API", async function (this: World, guest: string) {
    await request(app)
        .patch(`/reservations/${reservationIdOf(this, guest)}/status`)
        .auth(state(this).token, {type: "bearer"})
        .send({status: "CANCELLED"})
        .expect(200);
});

When("the calendar for {int} people from {int}:{int} to {int}:{int} is requested through the API",
    async function (this: World, quantity: number, fromHours: number, fromMinutes: number, toHours: number, toMinutes: number) {
        const response = await request(app)
            .get("/reservations/calendar")
            .query({from: atTime(fromHours, fromMinutes), to: atTime(toHours, toMinutes), quantity})
            .expect(200);
        state(this).calendar = response.body.available;
    });

Then("the API calendar contains {int}:{int}", function (this: World, hours: number, minutes: number) {
    assert.ok(state(this).calendar.includes(atTime(hours, minutes)), `calendar: ${state(this).calendar.join(", ")}`);
});

Then("the database shows the reservation of {word} as {string}", async function (this: World, guest: string, status: string) {
    const reservation = await state(this).prisma.reservation.findUnique({where: {id: reservationIdOf(this, guest)}});
    assert.equal(reservation?.status, status);
});

Then("{word} and {word} are assigned to the same table in the database", async function (this: World, first: string, second: string) {
    const links = await state(this).prisma.reservationTable.findMany({
        where: {reservationId: {in: [reservationIdOf(this, first), reservationIdOf(this, second)]}}
    });
    assert.equal(links.length, 2);
    assert.equal(new Set(links.map(link => link.tableId)).size, 1);
});

When("the reservation of {word} is confirmed twice at the same time through the API", async function (this: World, guest: string) {
    const path = `/reservations/${reservationIdOf(this, guest)}/status`;
    const token = state(this).token;
    const responses = await Promise.all([
        request(app).patch(path).auth(token, {type: "bearer"}).send({status: "CONFIRMED"}),
        request(app).patch(path).auth(token, {type: "bearer"}).send({status: "CONFIRMED"})
    ]);
    state(this).statusChanges = responses.map(response => response.status);
});

Then("exactly one of the status changes is accepted", function (this: World) {
    assert.deepEqual([...state(this).statusChanges].sort((a, b) => a - b), [200, 409]);
});
