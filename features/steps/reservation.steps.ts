import {Given, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {FakeDatabase} from "../../src/reservation/fake-database";
import {ReservationController} from "../../src/reservation/reservation.ctlr";
import {ReservationDTO} from "../../src/reservation/reservation.dto";
import {TooManyReservationError} from "../../src/reservation/errorHandling";
import {TimeOfDay} from "../../src/reservation/timeOfDay";
import Table, {TableDto} from "../../src/table/table";
import {InMemoryTableRepository} from "../../src/table/table.repository";

dayjs.extend(duration);

interface ReservationScenario {
    repository: FakeDatabase;
    controller: ReservationController;
    error?: TooManyReservationError;
    accepted: boolean;
    slots?: Date[];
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
    return new ReservationDTO(atTime(hours, minutes).toISOString(), "guest@example.com", "Guest", quantity);
}

async function configure(world: World, tables: Table[]): Promise<void> {
    const repository = new FakeDatabase();
    const tableRepository = new InMemoryTableRepository();
    await Promise.all(tables.map(table => tableRepository.upsert(table)));
    const controller = new ReservationController(repository, tableRepository, {
        tables,
        opens: new TimeOfDay(8),
        lastSeating: new TimeOfDay(20, 30),
        seatingDuration: dayjs.duration({minutes: 100})
    });
    scenarios.set(world, {repository, controller, accepted: false});
}

function table(capacity: number, community: boolean): TableDto {
    return new TableDto(1, capacity, "Table", community, "round", true, "UNKNOWN");
}

Given("there is a regular table for {int} people", function (this: World, capacity: number) {
    return configure(this, [table(capacity, false)]);
});

Given("there is a communal table for {int} people", function (this: World, capacity: number) {
    return configure(this, [table(capacity, true)]);
});

Given("there is a regular table for {int} people and one for {int} people",
    function (this: World, firstCapacity: number, secondCapacity: number) {
        return configure(this, [table(firstCapacity, false), table(secondCapacity, false)]);
});

Given("a reservation for {int} people at {int}:{int}",
    async function (this: World, quantity: number, hours: number, minutes: number) {
        await state(this).controller.post(reservation(quantity, hours, minutes));
    });

When("another reservation for {int} people at {int}:{int} is requested",
    async function (this: World, quantity: number, hours: number, minutes: number) {
        const scenario = state(this);
        try {
            await scenario.controller.post(reservation(quantity, hours, minutes));
            scenario.accepted = true;
        } catch (error) {
            if (!(error instanceof TooManyReservationError)) throw error;
            scenario.error = error;
        }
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
