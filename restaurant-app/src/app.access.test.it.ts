import {randomInt, randomUUID} from "node:crypto";
import request from "supertest";
import app from "./app";
import {AuthController} from "./auth/auth.controller";
import {DatabaseUserRepository} from "./auth/auth.repository";
import * as authRoutes from "./auth/auth.routes";
import {AuthService} from "./auth/auth.service";
import {createKeyRingFromEnv, createSecurityCodec} from "./auth/encryption/security";
import * as services from "./bootstrap/service-injection";
import {createAuthPrismaClient, createPrismaClient} from "./prisma/client";
import {ReservationDTO} from "./reservation/reservation";
import {DatabaseReservationRepository} from "./reservation/reservation.repository";
import {InMemoryReservationTaskRepository} from "./reservationTask/reservation.task.repository";
import {InMemoryEventStore} from "./table/history/event.repository";
import {AuthenticatedUser} from "./auth/user";

const prisma = createPrismaClient();
const authPrisma = createAuthPrismaClient();
const reservationRepository = new DatabaseReservationRepository(prisma);
const users = new DatabaseUserRepository(authPrisma);
const codec = createSecurityCodec(createKeyRingFromEnv({
    ACTIVE_KEY_ID: "test",
    APP_MASTER_KEYS: `test:${Buffer.alloc(32, 1).toString("base64url")}`
}));
const service = new AuthService(users, codec, "test-secret-with-at-least-32-bytes");
const phoneBase = randomInt(1_000_000_000, 9_999_999_998);
const userIds: string[] = [];

describe("reservation access with PostgreSQL and real tokens", () => {
    let aliceToken: string;
    let bobToken: string;
    let aliceReservationId: string;
    let bobReservationId: string;

    async function createReservationsFor(alice: { token: string; user: AuthenticatedUser }, bob: {
        token: string;
        user: AuthenticatedUser
    }) {
        const at = new Date();
        at.setDate(at.getDate() + 1);
        at.setHours(12, 0, 0, 0);
        aliceReservationId = (await reservationRepository.create(new ReservationDTO(at.toISOString(), alice.user.id, 2))).id;
        bobReservationId = (await reservationRepository.create(new ReservationDTO(at.toISOString(), bob.user.id, 2))).id;
    }

    function createSpyOns() {
        jest.spyOn(authRoutes, "getAuthController").mockReturnValue(new AuthController(service));
        jest.spyOn(services, "getReservationRepository").mockReturnValue(reservationRepository);
        jest.spyOn(services, "getTableEventStore").mockReturnValue(new InMemoryEventStore());
        jest.spyOn(services, "getReservationTaskRepository").mockReturnValue(new InMemoryReservationTaskRepository());
    }

    beforeEach(async () => {
        const alice = await createUser("Alice", `+49${phoneBase}`);
        const bob = await createUser("Bob", `+49${phoneBase + 1}`);
        aliceToken = alice.token;
        bobToken = bob.token;
        await createReservationsFor(alice, bob);
        createSpyOns();
    });

    afterEach(async () => {
        jest.restoreAllMocks();
        await prisma.reservation.deleteMany({where: {userId: {in: userIds}}});
        await authPrisma.user.deleteMany({where: {id: {in: userIds}}});
        userIds.length = 0;
    });

    afterAll(async () => {
        await Promise.all([prisma.$disconnect(), authPrisma.$disconnect()]);
    });

    test("lists only the authenticated user's reservations", async () => {
        const result = await request(app).get("/reservations").auth(aliceToken, {type: "bearer"}).expect(200);

        expect(result.body.reservations).toEqual([expect.objectContaining({id: aliceReservationId})]);
    });

    test("does not reveal another user's reservation", async () => {
        await request(app).get(`/reservations/${bobReservationId}`).auth(aliceToken, {type: "bearer"}).expect(404);
    });

    test("allows a user to read their own reservation", async () => {
        const result = await request(app).get(`/reservations/${bobReservationId}`).auth(bobToken, {type: "bearer"}).expect(200);

        expect(result.body.reservation).toMatchObject({id: bobReservationId});
    });
});

async function createUser(name: string, phone: string) {
    const email = `${name}-${randomUUID()}@example.com`;
    const verification = codec.verifyTokenCreate();
    const pending = await users.createPendingUserWithToken({
        name, emailEnc: codec.emailEnc(email), emailHash: codec.emailHash(email)
    }, verification.tokenHash, new Date(Date.now() + 60_000));
    userIds.push(pending.id);
    return service.completeRegistration({
        verificationToken: verification.rawToken, phone, password: "example-password"
    });
}

