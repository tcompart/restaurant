import request from "supertest";
import app from "./app";
import {AuthController} from "./auth/auth.controller";
import {AuthService} from "./auth/auth.service";
import {InMemoryAuthenticationRepository} from "./auth/auth.repository";
import {InvalidTokenError} from "./auth/auth.errors";
import * as authRoutes from "./auth/auth.routes";
import * as serviceInjection from "./bootstrap/service-injection";
import {createKeyRingFromEnv, createSecurityCodec} from "./auth/encryption/security";
import {AuthenticatedUser} from "./auth/user";
import {stubServices} from "./http/http.test.fixture";
import {ReservationDTO} from "./reservation/reservation";
import {InMemoryReservationRepository} from "./reservation/reservation.repository";

describe("access through the application", () => {
    let reservations: InMemoryReservationRepository;
    let authRepository: InMemoryAuthenticationRepository;
    let authService: AuthService;
    let codec: ReturnType<typeof createSecurityCodec>;
    let taskRepository: Awaited<ReturnType<typeof stubServices>>["taskRepository"];
    let firstTable: Awaited<ReturnType<typeof stubServices>>["firstTable"];
    let at: Date;
    const users: Record<string, AuthenticatedUser> = {
        alice: {id: "alice", name: "Alice", roles: ["USER"]},
        bob: {id: "bob", name: "Bob", roles: ["USER"]},
        staff: {id: "staff", name: "Staff", roles: ["STAFF"]},
        admin: {id: "admin", name: "Admin", roles: ["ADMIN"]}
    };

    beforeEach(async () => {
        ({reservationRepository: reservations, taskRepository, firstTable} = await stubServices());
        codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${Buffer.alloc(32, 1).toString("base64url")}`
        }));
        authRepository = new InMemoryAuthenticationRepository();
        const jwtSecret = "test-secret-with-at-least-32-bytes";
        jest.spyOn(serviceInjection, "getAuthRepository").mockReturnValue(authRepository);
        jest.spyOn(serviceInjection, "getSecurityCodec").mockReturnValue(codec);
        jest.spyOn(serviceInjection, "getAuthJwtSecret").mockReturnValue(jwtSecret);
        authService = new AuthService(authRepository, codec, jwtSecret);
        const controller = new AuthController(authService);
        jest.spyOn(controller, "verifyToken").mockImplementation(async token => {
            const user = users[token];
            if (!user) throw new InvalidTokenError();
            return user;
        });
        jest.spyOn(authRoutes, "getAuthController").mockReturnValue(controller);
        at = new Date();
        at.setDate(at.getDate() + 1);
        at.setHours(12, 0, 0, 0);
    });

    afterEach(() => jest.restoreAllMocks());

    async function createTask(tableId: string) {
        return taskRepository.create({
            reservationId: "reservation-1", tableIds: [tableId], taskType: "PREPARE_TABLE",
            reason: "Prepare table", dueAt: at, createdBy: "system"
        });
    }

    it.each(["alice", "bob"])("lists only %s's reservations", async user => {
        const own = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));
        const other = await reservations.create(new ReservationDTO(at.toISOString(), "bob", 2));

        const result = await request(app).get("/reservations").auth(user, {type: "bearer"}).expect(200);

        expect(result.body.reservations).toEqual([
            expect.objectContaining({id: user === "alice" ? own.id : other.id})
        ]);
    });

    it("keeps concurrent user scopes separate", async () => {
        const alice = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));
        const bob = await reservations.create(new ReservationDTO(at.toISOString(), "bob", 2));

        const results = await Promise.all([
            request(app).get("/reservations").auth("alice", {type: "bearer"}).expect(200),
            request(app).get("/reservations").auth("bob", {type: "bearer"}).expect(200)
        ]);

        expect(results.map(result => result.body.reservations)).toEqual([
            [expect.objectContaining({id: alice.id})],
            [expect.objectContaining({id: bob.id})]
        ]);
    });

    it("allows a user to read their own reservation", async () => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));

        const result = await request(app).get(`/reservations/${reservation.id}`).auth("alice", {type: "bearer"}).expect(200);

        expect(result.body.reservation).toMatchObject({id: reservation.id, userId: "alice"});
    });

    it("does not reveal another user's reservation", async () => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "bob", 2));

        await request(app).get(`/reservations/${reservation.id}`).auth("alice", {type: "bearer"}).expect(404);
    });

    it.each(["staff", "admin"])("lists all reservations for %s", async role => {
        const alice = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));
        const bob = await reservations.create(new ReservationDTO(at.toISOString(), "bob", 2));

        const result = await request(app).get("/reservations").auth(role, {type: "bearer"}).expect(200);

        expect(result.body.reservations).toEqual([
            expect.objectContaining({id: alice.id}),
            expect.objectContaining({id: bob.id})
        ]);
    });

    it.each(["staff", "admin"])("allows %s to read another user's reservation", async role => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "bob", 2));

        const result = await request(app).get(`/reservations/${reservation.id}`).auth(role, {type: "bearer"}).expect(200);

        expect(result.body.reservation).toMatchObject({id: reservation.id, userId: "bob"});
    });

    it("rejects an unauthenticated reservation list request", async () => {
        await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));

        await request(app).get("/reservations").expect(401, {message: "Unauthorized"});
    });

    it("rejects an unauthenticated request for an existing reservation", async () => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));

        await request(app).get(`/reservations/${reservation.id}`).expect(401, {message: "Unauthorized"});
    });

    it("rejects an unauthenticated reservation creation", async () => {
        await request(app).post("/reservations").send({at: at.toISOString(), quantity: 2}).expect(401);
    });

    it("rejects an unauthenticated reservation status change", async () => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));

        await request(app).patch(`/reservations/${reservation.id}/status`).send({status: "CONFIRMED"}).expect(401);
    });

    it("uses the authenticated identity when creating a reservation", async () => {
        const created = await request(app).post("/reservations").auth("alice", {type: "bearer"})
            .send({at: at.toISOString(), quantity: 2, userId: "bob"}).expect(201);

        await expect(reservations.findById(created.body.id)).resolves.toMatchObject({userId: "alice"});
    });

    it("rejects a user's reservation status change", async () => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));

        await request(app).patch(`/reservations/${reservation.id}/status`).auth("alice", {type: "bearer"})
            .send({status: "CONFIRMED"}).expect(403);
    });

    describe.each([
        ["unauthenticated", undefined, 401],
        ["ordinary user", "alice", 403]
    ] as const)("%s access to staff routes", (_description, token, status) => {
        const authorize = (req: request.Test) => token ? req.auth(token, {type: "bearer"}) : req;

        it("rejects listing tables", async () => {
            await authorize(request(app).get("/tables")).expect(status);
        });

        it("rejects table changes without modifying the table", async () => {
            const table = await firstTable();
            const change = {name: "Changed", isActive: true, reason: "Prepared", tableStatus: "SET_UP"};

            await authorize(request(app).patch(`/tables/${table.id}/status`).send(change)).expect(status);

            const tables = await request(app).get("/tables").auth("staff", {type: "bearer"}).expect(200);
            expect(tables.body.tables).toEqual([expect.objectContaining({id: table.id, name: table.name})]);
        });

        it("rejects listing tasks", async () => {
            await authorize(request(app).get("/tables/tasks")).expect(status);
        });

        it("rejects task completion without modifying the task", async () => {
            const table = await firstTable();
            const task = await createTask(table.id);

            await authorize(request(app).patch(`/tables/tasks/${task.id}/complete`)).expect(status);

            const tasks = await request(app).get("/tables/tasks").auth("staff", {type: "bearer"}).expect(200);
            expect(tasks.body.tasks).toEqual([expect.objectContaining({id: task.id, status: "OPEN"})]);
        });
    });

    it.each(["staff", "admin"])("allows %s to list tables", async role => {
        const table = await firstTable();

        const tables = await request(app).get("/tables").auth(role, {type: "bearer"}).expect(200);

        expect(tables.body.tables).toEqual([expect.objectContaining({id: table.id, name: table.name})]);
    });

    it.each(["staff", "admin"])("allows %s to list tasks", async role => {
        const table = await firstTable();
        const task = await createTask(table.id);

        const tasks = await request(app).get("/tables/tasks").auth(role, {type: "bearer"}).expect(200);

        expect(tasks.body.tasks).toEqual([expect.objectContaining({id: task.id, status: "OPEN"})]);
    });

    it.each(["staff", "admin"])("allows %s to change a table", async role => {
        const table = await firstTable();

        await request(app).patch(`/tables/${table.id}/status`).auth(role, {type: "bearer"})
            .send({name: "Prepared", isActive: true, reason: "Prepared", tableStatus: "SET_UP"}).expect(200);

        const updatedTables = await request(app).get("/tables").auth(role, {type: "bearer"}).expect(200);
        expect(updatedTables.body.tables).toEqual([expect.objectContaining({id: table.id, name: "Prepared"})]);
    });

    it.each(["staff", "admin"])("allows %s to complete a task", async role => {
        const table = await firstTable();
        const task = await createTask(table.id);

        await request(app).patch(`/tables/tasks/${task.id}/complete`).auth(role, {type: "bearer"}).expect(200);

        const updatedTasks = await request(app).get("/tables/tasks").auth(role, {type: "bearer"}).expect(200);
        expect(updatedTasks.body.tasks).toEqual([expect.objectContaining({id: task.id, status: "DONE"})]);
    });

    it.each(["staff", "admin"])("allows %s to change a reservation status", async role => {
        const reservation = await reservations.create(new ReservationDTO(at.toISOString(), "alice", 2));

        await request(app).patch(`/reservations/${reservation.id}/status`).auth(role, {type: "bearer"})
            .send({status: "CONFIRMED"}).expect(200);
        const result = await request(app).get(`/reservations/${reservation.id}`).auth("alice", {type: "bearer"}).expect(200);
        expect(result.body.reservation).toMatchObject({id: reservation.id, status: "CONFIRMED"});
    });

    it("accepts a real login token and derives the reservation owner from it", async () => {
        const codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${Buffer.alloc(32, 1).toString("base64url")}`
        }));
        const repository = new InMemoryAuthenticationRepository();
        const service = new AuthService(repository, codec, "test-secret-with-at-least-32-bytes");
        const verification = codec.verifyTokenCreate();
        await repository.createPendingUserWithToken({
            name: "Registered User",
            emailEnc: codec.emailEnc("user@example.com"),
            emailHash: codec.emailHash("user@example.com")
        }, verification.tokenHash, new Date(Date.now() + 60_000));
        const session = await service.completeRegistration({
            verificationToken: verification.rawToken,
            phone: "+491234567890",
            password: "example-password"
        });
        jest.mocked(authRoutes.getAuthController).mockReturnValue(new AuthController(service));

        const created = await request(app).post("/reservations").auth(session.token, {type: "bearer"})
            .send({at: at.toISOString(), quantity: 2, userId: "bob"}).expect(201);

        await expect(reservations.findById(created.body.id)).resolves.toMatchObject({userId: session.user.id});
    });

    it("rejects an invalid login token", async () => {
        await request(app).get("/reservations").auth("invalid", {type: "bearer"}).expect(401);
    });

    it("keeps availability public and takes other users' reservations into account", async () => {
        await reservations.create(new ReservationDTO(at.toISOString(), "bob", 10));

        await request(app).get("/reservations/availability")
            .query({at: at.toISOString(), quantity: 1}).expect(200, {available: false});
    });

    it("keeps the calendar public and takes other users' reservations into account", async () => {
        await reservations.create(new ReservationDTO(at.toISOString(), "bob", 10));
        const to = new Date(at.getTime() + 2 * 60 * 60 * 1000);

        await request(app).get("/reservations/calendar")
            .query({from: at.toISOString(), to: to.toISOString(), quantity: 1})
            .expect(200, {available: []});
    });

    it("allows registration verification requests without authentication", async () => {
        await request(app).post("/auth/verify").send({}).expect(400);
    });

    describe("admin user management routes", () => {
        async function createVerifiedUser(name: string, email: string) {
            const verification = codec.verifyTokenCreate();
            await authRepository.createPendingUserWithToken({
                name,
                emailEnc: codec.emailEnc(email),
                emailHash: codec.emailHash(email)
            }, verification.tokenHash, new Date(Date.now() + 60_000));
            return (await authService.completeRegistration({
                verificationToken: verification.rawToken,
                phone: "+491234567890",
                password: "example-password"
            })).user;
        }

        it("rejects unauthenticated access to user list with 401", async () => {
            await request(app).get("/admin/users").expect(401);
        });

        it.each(["alice", "staff"])("forbids %s from listing users with 403", async role => {
            await request(app).get("/admin/users").auth(role, {type: "bearer"}).expect(403);
        });

        it("allows admin to list verified users with masked emails", async () => {
            const verifiedUser = await createVerifiedUser("Alice", "alice@example.com");

            const result = await request(app).get("/admin/users").auth("admin", {type: "bearer"}).expect(200);

            expect(result.body.users).toEqual([
                {id: verifiedUser.id, name: "Alice", email: "a***@example.com", roles: ["USER"]}
            ]);
        });

        it("rejects unauthenticated role updates with 401", async () => {
            await request(app).patch("/admin/users/alice/roles").send({roles: ["USER", "STAFF"]}).expect(401);
        });

        it.each(["alice", "staff"])("forbids %s from updating user roles with 403", async role => {
            await request(app).patch("/admin/users/alice/roles").auth(role, {type: "bearer"})
                .send({roles: ["USER", "STAFF"]}).expect(403);
        });

        it("allows admin to update a user's roles", async () => {
            const verifiedUser = await createVerifiedUser("Alice", "alice@example.com");

            const result = await request(app).patch(`/admin/users/${verifiedUser.id}/roles`)
                .auth("admin", {type: "bearer"})
                .send({roles: ["USER", "STAFF"]})
                .expect(200);

            expect(result.body.user).toEqual({
                id: verifiedUser.id, name: "Alice", email: "a***@example.com", roles: ["USER", "STAFF"]
            });
        });
    });
});
