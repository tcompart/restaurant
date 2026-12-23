import {After, Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {ReservationController} from "../../src/reservation/reservation.ctlr";
import {ReservationDTO} from "../../src/reservation/reservation";
import {BadRequest, ReservationStatusChangeError, TooManyReservationError} from "../../src/error/errorHandling";
import {TimeOfDay} from "../../src/time/timeOfDay";
import Table, {TableDto, TableSetupStatus} from "../../src/table/table";
import {PrismaClient} from "@prisma/client";
import {DatabaseEventRepository, InMemoryEventStore} from "../../src/table/history/event.repository";
import {TableViewService} from "../../src/table/history/table.view.service";
import {deleteAllTables, saveTable, storeTables} from "../../src/table/table.test.fixture";
import {seedTestUser, someUserId} from "../../src/auth/auth.test.fixture";
import {createPrismaClient} from "../../src/prisma/client";
import {
    DatabaseReservationRepository,
    InMemoryReservationRepository
} from "../../src/reservation/reservation.repository";

dayjs.extend(duration);

interface ReservationScenario {
    repository: InMemoryReservationRepository;
    controller: ReservationController;
    error?: TooManyReservationError;
    accepted: boolean;
    availability?: boolean;
    slots?: Date[];
    concurrentAccepted?: number;
    reservationId?: string;
    statusError?: Error;
    db?: {
        repository: DatabaseReservationRepository;
        tableEvents: DatabaseEventRepository;
        controller: ReservationController;
        prisma: PrismaClient;
        acceptedReservationIds: string[];
        lastError?: unknown;
    };
}

const scenarios = new WeakMap<World, ReservationScenario>();

function state(world: World): ReservationScenario {
    const scenario = scenarios.get(world);
    assert.ok(scenario, "A table must be configured first");
    return scenario;
}

function atTime(hours: number, minutes: number): Date {
    return new Date(2030, 0, 15, hours, minutes, 0, 0);
}

function reservation(quantity: number, hours: number, minutes: number): ReservationDTO {
    return new ReservationDTO(atTime(hours, minutes).toISOString(), someUserId, quantity);
}

async function configure(world: World, tables: Table[]): Promise<void> {
    const repository = new InMemoryReservationRepository();
    const tableEvents = new InMemoryEventStore();
    await storeTables(tableEvents, ...tables);
    const controller = new ReservationController(repository, new TableViewService(tableEvents), {
        tables,
        opens: new TimeOfDay(8),
        lastSeating: new TimeOfDay(20, 30),
        seatingDuration: dayjs.duration({minutes: 100})
    }, undefined, {kind: "all"});
    scenarios.set(world, {repository, controller, accepted: false});
}

function table(capacity: number, community: boolean, isActive = true, setupStatus: TableSetupStatus = "UNKNOWN"): TableDto {
    return new TableDto({minCapacity: 1, maxCapacity: capacity, name: "Table", communityTable: community, shape: "round", isActive, setupStatus});
}

Given("there is a regular table for {int} people", function (this: World, capacity: number) {
    return configure(this, [table(capacity, false)]);
});

Given("there is a communal table for {int} people", function (this: World, capacity: number) {
    return configure(this, [table(capacity, true)]);
});

Given("there is an inactive regular table for {int} people", function (this: World, capacity: number) {
    return configure(this, [table(capacity, false, false)]);
});

Given("there is a regular table for {int} people with setup status {string}", function (this: World, capacity: number, setupStatus: string) {
    return configure(this, [table(capacity, false, true, setupStatus as TableSetupStatus)]);
});

Given("there are {int} regular tables for {int} people", function (this: World, tableCount: number, capacity: number) {
    const tables = Array.from({length: tableCount}, (_, index) =>
        new TableDto({
            minCapacity: 1,
            maxCapacity: capacity,
            name: `Table-${index + 1}`,
            communityTable: false,
            shape: "round",
            isActive: true,
            setupStatus: "UNKNOWN"
        })
    );
    return configure(this, tables);
});

Given("there is a regular table for {int} people and one for {int} people",
    function (this: World, firstCapacity: number, secondCapacity: number) {
        return configure(this, [table(firstCapacity, false), table(secondCapacity, false)]);
});

Given("a reservation for {int} people at {int}:{int}",
    async function (this: World, quantity: number, hours: number, minutes: number) {
        const scenario = state(this);
        scenario.reservationId = (await scenario.controller.post(reservation(quantity, hours, minutes))).id;
    });

When("the reservation passes through {string}", async function (this: World, statuses: string) {
    const scenario = state(this);
    assert.ok(scenario.reservationId, "A reservation must be made first");
    for (const status of statuses.split(",").map(value => value.trim())) {
        try {
            await scenario.controller.changeStatus(scenario.reservationId, status);
        } catch (error) {
            if (!(error instanceof Error)) throw error;
            scenario.statusError = error;
            return;
        }
    }
});

Then("the reservation status is {string}", async function (this: World, status: string) {
    const scenario = state(this);
    assert.ok(scenario.reservationId, "A reservation must be made first");
    const saved = await scenario.controller.getById(scenario.reservationId);
    assert.equal(saved.status, status);
});

Then("the status change is rejected", function (this: World) {
    assert.ok(state(this).statusError instanceof ReservationStatusChangeError, "The status change should have been rejected");
});

When("another reservation for {int} people at {int}:{int} is requested",
    async function (this: World, quantity: number, hours: number, minutes: number) {
        const scenario = state(this);
        try {
            await scenario.controller.post(reservation(quantity, hours, minutes));
            scenario.accepted = true;
        } catch (error) {
            if (error instanceof BadRequest) {
                scenario.accepted = false;
                scenario.error = new TooManyReservationError();
                return;
            }
            if (!(error instanceof TooManyReservationError)) throw error;
            scenario.error = error;
        }
    });

When("availability is checked for {int} people at {int}:{int}",
    async function (this: World, quantity: number, hours: number, minutes: number) {
        try {
            state(this).availability = await state(this).controller.checkAvailability(atTime(hours, minutes).toISOString(), quantity);
        } catch (error) {
            if (error instanceof BadRequest) {
                state(this).availability = false;
                return;
            }
            throw error;
        }
    });

Then("availability is {word}", function (this: World, value: string) {
    assert.notEqual(state(this).availability, undefined, "Availability must be checked first");
    assert.equal(state(this).availability, value === "true");
});

Then("the reservation is accepted", function (this: World) {
    assert.equal(state(this).accepted, true);
    assert.equal(state(this).error, undefined);
});

Then("the reservation is rejected because there are no seats available", function (this: World) {
    assert.equal(state(this).accepted, false);
    assert.ok(state(this).error instanceof TooManyReservationError);
});

Then("the saved reservation count is {int}", function (this: World, count: number) {
    assert.equal(state(this).repository.length, count);
});

Then("there are {int} saved reservations", function (this: World, count: number) {
    assert.equal(state(this).repository.length, count);
});

Then("there is no space for one more person at {int}:{int}",
    async function (this: World, hours: number, minutes: number) {
        assert.equal(await state(this).controller.checkAvailability(atTime(hours, minutes).toISOString(), 1), false);
    });

When("the calendar is requested for {int} people from {int}:{int} to {int}:{int}",
    async function (this: World, quantity: number, fromHours: number, fromMinutes: number, toHours: number, toMinutes: number) {
        const scenario = state(this);
        scenario.slots = await scenario.controller.checkAvailabilityFromTo(
            atTime(fromHours, fromMinutes).toISOString(), atTime(toHours, toMinutes).toISOString(), quantity
        );
    });

Then("the calendar contains the time {int}:{int}", function (this: World, hours: number, minutes: number) {
    const slots = state(this).slots;
    assert.ok(slots, "The calendar must be requested first");
    assert.ok(slots.some(slot => slot.getTime() === atTime(hours, minutes).getTime()));
});

Then("the calendar does not contain the time {int}:{int}", function (this: World, hours: number, minutes: number) {
    const slots = state(this).slots;
    assert.ok(slots, "The calendar must be requested first");
    assert.ok(!slots.some(slot => slot.getTime() === atTime(hours, minutes).getTime()));
});

Given("an empty reservation database", async function (this: World) {
    const prisma = createPrismaClient();
    const repository = new DatabaseReservationRepository(prisma);
    const tableEvents = new DatabaseEventRepository(prisma);
    const controller = new ReservationController(repository, new TableViewService(tableEvents));

    await repository.deleteAll();
    await deleteAllTables(prisma);
    await seedTestUser(someUserId);

    scenarios.set(this, {
        repository: new InMemoryReservationRepository(),
        controller: new ReservationController(new InMemoryReservationRepository(), new TableViewService(new InMemoryEventStore()), {
            tables: [],
            opens: new TimeOfDay(8),
            lastSeating: new TimeOfDay(20, 30),
            seatingDuration: dayjs.duration({minutes: 100})
        }),
        accepted: false,
        db: {
            repository,
            tableEvents,
            controller,
            prisma,
            acceptedReservationIds: [],
        }
    });
});

After(async function (this: World) {
    const scenario = scenarios.get(this);
    if (scenario?.db) {
        await scenario.db.prisma.$disconnect();
    }
});

Given("the database contains a regular table for {int} people", async function (this: World, capacity: number) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");
    await saveTable(scenario.db.tableEvents, new TableDto({minCapacity: 1, maxCapacity: capacity, name: "DB Regular", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP"}));
});

Given("the database contains a communal table for {int} people", async function (this: World, capacity: number) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");
    await saveTable(scenario.db.tableEvents, new TableDto({minCapacity: 1, maxCapacity: capacity, name: "DB Communal", communityTable: true, shape: "round", isActive: true, setupStatus: "SET_UP"}));
});

When(/^a reservation named "([^"]+)" for (\d+) guests? at (\d+):(\d+) is requested through the database$/,
    async function (this: World, name: string, quantityRaw: string, hoursRaw: string, minutesRaw: string) {
        const scenario = state(this);
        assert.ok(scenario.db, "Database scenario state must be initialized first");

        const quantity = Number(quantityRaw);
        const hours = Number(hoursRaw);
        const minutes = Number(minutesRaw);
        const at = atTime(hours, minutes);
        try {
            const saved = await scenario.db.controller.post(
                new ReservationDTO(at.toISOString(), someUserId, quantity)
            );
            scenario.db.acceptedReservationIds.push(saved.id);
            scenario.db.lastError = undefined;
        } catch (error) {
            scenario.db.lastError = error;
        }
    });

Then("the database reservation is accepted", function (this: World) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");
    assert.equal(scenario.db.lastError, undefined);
});

Then("the database reservation is rejected because there are no seats available", function (this: World) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");
    assert.ok(scenario.db.lastError instanceof TooManyReservationError);
});

Then("the database contains {int} saved reservation", async function (this: World, count: number) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");
    const reservations = await scenario.db.repository.read(new Date(2030, 0, 15, 0, 0), new Date(2030, 0, 15, 23, 59, 59, 999));
    assert.equal(reservations.length, count);
});

Then("the database contains {int} saved reservations", async function (this: World, count: number) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");
    const reservations = await scenario.db.repository.read(new Date(2030, 0, 15, 0, 0), new Date(2030, 0, 15, 23, 59, 59, 999));
    assert.equal(reservations.length, count);
});

Then("all accepted reservations are assigned to the same table in the database", async function (this: World) {
    const scenario = state(this);
    assert.ok(scenario.db, "Database scenario state must be initialized first");

    const assignments = await scenario.db.prisma.reservationTable.findMany({
        where: {reservationId: {in: scenario.db.acceptedReservationIds}},
        select: {reservationId: true, tableId: true}
    });

    assert.equal(assignments.length, scenario.db.acceptedReservationIds.length);
    const distinctTableIds = new Set(assignments.map(assignment => assignment.tableId));
    assert.equal(distinctTableIds.size, 1);
});

When("two groups reserve the table at {int}:{int} at the same time", async function (this: World, hours: number, minutes: number) {
    const scenario = state(this);
    const at = atTime(hours, minutes).toISOString();

    const [first, second] = await Promise.allSettled([
        scenario.controller.post(new ReservationDTO(at, someUserId, 4)),
        scenario.controller.post(new ReservationDTO(at, someUserId, 4)),
    ]);

    scenario.concurrentAccepted = [first, second].filter(result => result.status === "fulfilled").length;
});

Then("exactly one reservation is accepted", function (this: World) {
    assert.equal(state(this).concurrentAccepted, 1);
});