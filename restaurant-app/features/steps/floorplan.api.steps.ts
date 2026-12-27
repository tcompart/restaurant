import {DataTable, After, Before, Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import jwt from "jsonwebtoken";
import request from "supertest";
import {PrismaClient} from "@prisma/client";
import app from "../../src/app";
import {closeDatabaseConnections, getSecurityCodec} from "../../src/bootstrap/service-injection";
import {createAuthPrismaClient, createPrismaClient} from "../../src/prisma/client";
import {UserRole} from "../../src/auth/user";
import {DatabaseEventRepository} from "../../src/table/history/event.repository";
import {deleteAllTables, saveTable} from "../../src/table/table.test.fixture";
import {TableDto} from "../../src/table/table";
import {setupApiTestEnvironment} from "../support/api-test-environment";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

type Placement = {
    tableId: string; zoneId: string; x: number; y: number; rotation: number;
    name: string; shape: string; width: number; depth: number; height: number;
};

type FloorPlanZoneLayout = {
    id: string;
    name: string;
    width: number;
    depth: number;
    isActive: boolean;
    tables: Placement[];
    combinations: unknown[];
};

type FloorPlanBody = {
    layoutId?: string;
    layoutName?: string;
    zones: FloorPlanZoneLayout[];
    unplacedTables: Array<{ id: string }>;
};

type FloorPlanScenario = {
    prisma: PrismaClient;
    authPrisma: PrismaClient;
    restoreEnv: () => void;
    tokens: Map<string, string>;
    zoneIdsByName: Map<string, string>;
    layoutIdsByName: Map<string, string>;
    tableIdsByName: Map<string, string>;
    lastStatus?: number;
};

const scenarios = new WeakMap<World, FloorPlanScenario>();

function state(world: World): FloorPlanScenario {
    const scenario = scenarios.get(world);
    assert.ok(scenario, "The floorPlan API scenario must be initialized first");
    return scenario;
}

function tokenOf(world: World, name: string): string {
    const token = state(world).tokens.get(name);
    assert.ok(token, `Token for ${name} must exist first`);
    return token;
}

function idOf(ids: Map<string, string>, name: string, kind: string): string {
    const id = ids.get(name);
    assert.ok(id, `${kind} ${name} must exist first`);
    return id;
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

async function cleanDatabase(prisma: PrismaClient, authPrisma: PrismaClient): Promise<void> {
    await prisma.layoutHistory.deleteMany();
    await prisma.layout.deleteMany();
    await prisma.zoneHistory.deleteMany();
    await prisma.zone.deleteMany();
    await prisma.reservation.deleteMany();
    await deleteAllTables(prisma);
    await authPrisma.user.deleteMany();
}

Before({tags: "@floorPlan-API"}, async function (this: World) {
    const restoreEnv = setupApiTestEnvironment();
    let initialized = false;
    try {
        const prisma = createPrismaClient();
        const authPrisma = createAuthPrismaClient();
        await cleanDatabase(prisma, authPrisma);

        scenarios.set(this, {
            prisma,
            authPrisma,
            restoreEnv,
            tokens: new Map(),
            zoneIdsByName: new Map(),
            layoutIdsByName: new Map(),
            tableIdsByName: new Map()
        });
        initialized = true;
    } finally {
        if (!initialized) restoreEnv();
    }
});

After({tags: "@floorPlan-API"}, async function (this: World) {
    const scenario = state(this);
    try {
        await cleanDatabase(scenario.prisma, scenario.authPrisma);
    } finally {
        scenario.restoreEnv();
    }
    await closeDatabaseConnections();
    await scenario.prisma.$disconnect();
    await scenario.authPrisma.$disconnect();
});

async function seedUser(world: World, name: string, roles: UserRole[]): Promise<void> {
    const scenario = state(world);
    const codec = getSecurityCodec();
    const index = scenario.tokens.size + 1;
    const email = `${name.toLowerCase()}.${index}@example.com`;
    const phone = `+49171000000${index}`;
    const created = await scenario.authPrisma.user.create({
        data: {
            name,
            emailEnc: codec.emailEnc(email),
            emailHash: codec.emailHash(email),
            phoneEnc: codec.phoneEnc(phone),
            phoneHash: codec.phoneHash(phone),
            passwordHash: await codec.passwordHash("StrongPassword123!"),
            is_verified: true,
            is_email_verified: true,
            roles
        }
    });
    scenario.tokens.set(name, signToken(created.id, roles));
}

async function publicFloorPlan(layoutId?: string): Promise<FloorPlanBody> {
    const query = layoutId === undefined ? "" : `?layoutId=${encodeURIComponent(layoutId)}`;
    const response = await request(app).get(`/floorplan${query}`).expect(200);
    return response.body;
}

function zoneOf(floorPlan: FloorPlanBody, zoneName: string): FloorPlanZoneLayout {
    const zone = floorPlan.zones.find(item => item.name === zoneName);
    assert.ok(zone, `Expected zone ${zoneName} in floor plan`);
    return zone;
}

Given("a staff user {string} exists for the floor plan API", async function (this: World, name: string) {
    await seedUser(this, name, ["USER", "STAFF"]);
});

Given("a regular user {string} exists for the floor plan API", async function (this: World, name: string) {
    await seedUser(this, name, ["USER"]);
});

Given("a table {string} exists for the floor plan API", async function (this: World, tableName: string) {
    const scenario = state(this);
    const table = await saveTable(
        new DatabaseEventRepository(scenario.prisma),
        new TableDto({name: tableName, shape: "square", minCapacity: 2, maxCapacity: 4})
    );
    scenario.tableIdsByName.set(tableName, table.id);
});

When("{string} creates a zone {string} with width {int} cm and depth {int} cm",
    async function (this: World, actorName: string, zoneName: string, width: number, depth: number) {
        const response = await request(app)
            .post("/zones")
            .auth(tokenOf(this, actorName), {type: "bearer"})
            .send({name: zoneName, width, depth})
            .expect(201);

        state(this).lastStatus = response.status;
        state(this).zoneIdsByName.set(zoneName, response.body.zone.id);
    });

When("{string} attempts to create a zone {string} with width {int} cm and depth {int} cm",
    async function (this: World, actorName: string, zoneName: string, width: number, depth: number) {
        const response = await request(app)
            .post("/zones")
            .auth(tokenOf(this, actorName), {type: "bearer"})
            .send({name: zoneName, width, depth});

        state(this).lastStatus = response.status;
    });

When("{string} updates zone {string} with:",
    async function (this: World, actorName: string, existingName: string, table: DataTable) {
        const {name, width, depth, active, reason} = table.rowsHash();
        const zoneId = idOf(state(this).zoneIdsByName, existingName, "Zone");

        const response = await request(app)
            .patch(`/zones/${zoneId}`)
            .auth(tokenOf(this, actorName), {type: "bearer"})
            .send({name, width: Number(width), depth: Number(depth), isActive: active === "true", reason})
            .expect(200);

        state(this).lastStatus = response.status;
        state(this).zoneIdsByName.set(name, response.body.zone.id);
    });

When("{string} requests the floor plan layout", async function (this: World, actorName: string) {
    const response = await request(app)
        .get("/floorplan")
        .auth(tokenOf(this, actorName), {type: "bearer"});

    state(this).lastStatus = response.status;
});

When("the floor plan is requested without authentication", async function (this: World) {
    state(this).lastStatus = (await request(app).get("/floorplan")).status;
});

When("the floor plan is requested without authentication for layout {string}",
    async function (this: World, layoutId: string) {
        state(this).lastStatus = (await request(app).get("/floorplan").query({layoutId})).status;
    });

type AnonymousCall = () => request.Test;

const anonymousCalls: Record<string, AnonymousCall> = {
    "the zones are requested": () => request(app).get("/zones"),
    "a zone is created": () => request(app).post("/zones").send({name: "Innenraum", width: 800, depth: 600}),
    "a zone is updated": () => request(app).patch(`/zones/${UNKNOWN_ID}`)
        .send({name: "Innenraum", width: 800, depth: 600, isActive: true, reason: "Test"}),
    "the layouts are requested": () => request(app).get("/layouts"),
    "a layout is requested by id": () => request(app).get(`/layouts/${UNKNOWN_ID}`),
    "a layout is created": () => request(app).post("/layouts")
        .send({name: "Wochenende", activeFrom: "2020-01-01T00:00:00.000Z"}),
    "a layout is updated": () => request(app).patch(`/layouts/${UNKNOWN_ID}`)
        .send({name: "Wochenende", isActive: true, reason: "Test"}),
    "layout placements are updated": () => request(app).patch(`/layouts/${UNKNOWN_ID}/placements`)
        .send({placements: [], reason: "Test"})
};

When(
    /^(the zones are requested|a zone is created|a zone is updated|the layouts are requested|a layout is requested by id|a layout is created|a layout is updated|layout placements are updated) without authentication$/,
    async function (this: World, phrase: string) {
        state(this).lastStatus = (await anonymousCalls[phrase]()).status;
    }
);

When("{string} requests the zones", async function (this: World, actorName: string) {
    const response = await request(app).get("/zones").auth(tokenOf(this, actorName), {type: "bearer"});
    state(this).lastStatus = response.status;
});

When("{string} requests the layouts", async function (this: World, actorName: string) {
    const response = await request(app).get("/layouts").auth(tokenOf(this, actorName), {type: "bearer"});
    state(this).lastStatus = response.status;
});

When("{string} creates an active layout {string} starting at {string}",
    async function (this: World, actorName: string, layoutName: string, activeFrom: string) {
        const response = await request(app)
            .post("/layouts")
            .auth(tokenOf(this, actorName), {type: "bearer"})
            .send({name: layoutName, activeFrom, isActive: true})
            .expect(201);

        state(this).lastStatus = response.status;
        state(this).layoutIdsByName.set(layoutName, response.body.layout.id);
    });

When("{string} updates layout {string} to name {string}, active {word} with reason {string}",
    async function (this: World, actorName: string, existingName: string, newName: string, activeWord: string, reason: string) {
        const layoutId = idOf(state(this).layoutIdsByName, existingName, "Layout");
        const response = await request(app)
            .patch(`/layouts/${layoutId}`)
            .auth(tokenOf(this, actorName), {type: "bearer"})
            .send({name: newName, isActive: activeWord === "true", reason})
            .expect(200);

        state(this).lastStatus = response.status;
        state(this).layoutIdsByName.set(newName, response.body.layout.id);
    });

async function updatePlacements(world: World, actorName: string, layoutName: string, change: object, reason: string) {
    const layoutId = idOf(state(world).layoutIdsByName, layoutName, "Layout");
    const response = await request(app)
        .patch(`/layouts/${layoutId}/placements`)
        .auth(tokenOf(world, actorName), {type: "bearer"})
        .send({placements: [change], reason})
        .expect(200);
    state(world).lastStatus = response.status;
}

When("{string} places table {string} in layout {string} with:",
    async function (this: World, actorName: string, tableName: string, layoutName: string, table: DataTable) {
        const {zone, x, y, rotation, reason} = table.rowsHash();
        const scenario = state(this);
        const change = {
            tableId: idOf(scenario.tableIdsByName, tableName, "Table"),
            placement: {
                zoneId: idOf(scenario.zoneIdsByName, zone, "Zone"),
                x: Number(x),
                y: Number(y),
                rotation: Number(rotation)
            }
        };
        await updatePlacements(this, actorName, layoutName, change, reason);
    });

When("{string} attempts to place table {string} in layout {string} with:",
    async function (this: World, actorName: string, tableName: string, layoutName: string, table: DataTable) {
        const {zone, x, y, rotation, reason} = table.rowsHash();
        const scenario = state(this);
        const layoutId = idOf(scenario.layoutIdsByName, layoutName, "Layout");
        const response = await request(app)
            .patch("/layouts/" + layoutId + "/placements")
            .auth(tokenOf(this, actorName), {type: "bearer"})
            .send({
                placements: [{
                    tableId: idOf(scenario.tableIdsByName, tableName, "Table"),
                    placement: {
                        zoneId: idOf(scenario.zoneIdsByName, zone, "Zone"),
                        x: Number(x),
                        y: Number(y),
                        rotation: Number(rotation)
                    }
                }],
                reason
            });
        scenario.lastStatus = response.status;
    });

When("{string} removes table {string} from layout {string} with reason {string}",
    async function (this: World, actorName: string, tableName: string, layoutName: string, reason: string) {
        const change = {tableId: idOf(state(this).tableIdsByName, tableName, "Table"), placement: null};
        await updatePlacements(this, actorName, layoutName, change, reason);
    });

Then("the floor plan layout contains zone {string} with width {int} cm, depth {int} cm, and active status {word}",
    async function (this: World, zoneName: string, width: number, depth: number, activeWord: string) {
        const match = zoneOf(await publicFloorPlan(), zoneName);
        assert.equal(match.width, width);
        assert.equal(match.depth, depth);
        assert.equal(match.isActive, activeWord === "true");
        assert.ok(Array.isArray(match.tables));
        assert.ok(Array.isArray(match.combinations));
    });

Then("the zone list contains {string}", async function (this: World, zoneName: string) {
    const token = [...state(this).tokens.values()][0];
    const response = await request(app)
        .get("/zones")
        .auth(token, {type: "bearer"})
        .expect(200);

    const zones: Array<{ name: string }> = response.body.zones;
    assert.ok(zones.some(zone => zone.name === zoneName), `Expected zone ${zoneName} in zone list`);
});

Then("the layout list contains {string}", async function (this: World, layoutName: string) {
    const token = [...state(this).tokens.values()][0];
    const response = await request(app)
        .get("/layouts")
        .auth(token, {type: "bearer"})
        .expect(200);

    const layouts: Array<{ name: string }> = response.body.layouts;
    assert.ok(layouts.some(layout => layout.name === layoutName), `Expected layout ${layoutName} in layout list`);
});

Then("the layout {string} is active {word}", async function (this: World, layoutName: string, activeWord: string) {
    const layoutId = idOf(state(this).layoutIdsByName, layoutName, "Layout");
    const token = [...state(this).tokens.values()][0];
    const response = await request(app)
        .get(`/layouts/${layoutId}`)
        .auth(token, {type: "bearer"})
        .expect(200);

    assert.equal(response.body.layout.isActive, activeWord === "true");
});

async function assertPlaced(world: World, tableName: string, table: DataTable, layoutId?: string) {
    const {zone: zoneName, x, y, rotation} = table.rowsHash();
    const scenario = state(world);
    const floorPlan = await publicFloorPlan(layoutId);
    const tableId = idOf(scenario.tableIdsByName, tableName, "Table");
    const zone = zoneOf(floorPlan, zoneName);
    const placed = zone.tables.find(entry => entry.tableId === tableId);
    assert.ok(placed);
    assert.equal(placed.name, tableName);
    assert.equal(placed.shape, "square");
    assert.deepEqual([placed.width, placed.depth, placed.height], [80, 80, 75]);
    assert.deepEqual(
        {tableId: placed.tableId, zoneId: placed.zoneId, x: placed.x, y: placed.y, rotation: placed.rotation},
        {tableId, zoneId: zone.id, x: Number(x), y: Number(y), rotation: Number(rotation)}
    );
}

Then("a later update by {string} to layout {string} can overwrite an earlier one",
    async function (this: World, actorName: string, layoutName: string) {
        const layoutId = idOf(state(this).layoutIdsByName, layoutName, "Layout");
        const token = tokenOf(this, actorName);
        await request(app).get(`/layouts/${layoutId}`).auth(token, {type: "bearer"}).expect(200);
        for (const name of ["Erster Entwurf", "Zweiter Entwurf"]) {
            await request(app).patch(`/layouts/${layoutId}`).auth(token, {type: "bearer"})
                .send({name, isActive: true, reason: "Test"}).expect(200);
        }
        const current = await request(app).get(`/layouts/${layoutId}`).auth(token, {type: "bearer"}).expect(200);
        assert.equal(current.body.layout.name, "Zweiter Entwurf");
    });

Then("concurrent updates to layout {string} by {string} preserve a consistent history",
    async function (this: World, layoutName: string, actorName: string) {
        const layoutId = idOf(state(this).layoutIdsByName, layoutName, "Layout");
        const token = tokenOf(this, actorName);
        const responses = await Promise.all(["Erster Entwurf", "Zweiter Entwurf"].map(name =>
            request(app).patch(`/layouts/${layoutId}`).auth(token, {type: "bearer"}).send({
                name, isActive: true, reason: "Parallele Bearbeitung"
            })
        ));
        const statuses = responses.map(response => response.status).sort((a, b) => (a - b));
        assert.ok(statuses[0] === 200 && (statuses[1] === 200 || statuses[1] === 409));
        const events = await state(this).prisma.layoutHistory.findMany({where: {layoutId}, orderBy: {version: "asc"}});
        assert.deepEqual(events.map(event => event.eventType), ["LAYOUT_CREATED", ...statuses.filter(status => status === 200).map(() => "LAYOUT_RENAMED")]);
        assert.deepEqual(events.map(event => event.version), events.map((_, index) => index + 1));
    });

Then("the public floor plan shows table {string} with:",
    async function (this: World, tableName: string, table: DataTable) {
        await assertPlaced(this, tableName, table);
    });

Then("the public floor plan for layout {string} shows table {string} with:",
    async function (this: World, layoutName: string, tableName: string, table: DataTable) {
        const layoutId = idOf(state(this).layoutIdsByName, layoutName, "Layout");
        await assertPlaced(this, tableName, table, layoutId);
    });

Then("table {string} is not among the unplaced tables of the public floor plan",
    async function (this: World, tableName: string) {
        const tableId = idOf(state(this).tableIdsByName, tableName, "Table");
        const floorPlan = await publicFloorPlan();
        assert.ok(!floorPlan.unplacedTables.some(table => table.id === tableId), `Table ${tableName} is unplaced`);
    });

Then("table {string} is among the unplaced tables of the public floor plan",
    async function (this: World, tableName: string) {
        const tableId = idOf(state(this).tableIdsByName, tableName, "Table");
        const floorPlan = await publicFloorPlan();
        assert.ok(floorPlan.unplacedTables.some(table => table.id === tableId), `Table ${tableName} is not unplaced`);
    });

Then("the public floor plan shows no tables in zone {string}", async function (this: World, zoneName: string) {
    assert.deepEqual(zoneOf(await publicFloorPlan(), zoneName).tables, []);
});

Then("the floor plan API rejects the request with status {int}", function (this: World, expectedStatus: number) {
    assert.equal(state(this).lastStatus, expectedStatus);
});

Then("the floor plan API responds with status {int}", function (this: World, expectedStatus: number) {
    assert.equal(state(this).lastStatus, expectedStatus);
});
