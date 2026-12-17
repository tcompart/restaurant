import {Given, setWorldConstructor, Then, When, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {InMemoryEventStore} from "../../src/table/history/event.repository";
import {TableViewService} from "../../src/table/history/table.view.service";
import TableService from "../../src/table/table.service";
import Table, {TableDto, TableSetupStatus} from "../../src/table/table";
import {ReservationDTO, ReservationImpl} from "../../src/reservation/reservation";
import ReservationService from "../../src/reservation/reservation.service";
import {InMemoryReservationTaskRepository} from "../../src/reservationTask/reservation.task.repository";
import {ReservationTaskEntity, ReservationTaskType} from "../../src/reservationTask/reservationTask";
import {Default} from "../../src/configuration/configuration";
import {InMemoryReservationRepository} from "../../src/reservation/reservation.repository";
import ReservationTaskService from "../../src/reservationTask/reservation.task.service";
import {ReservationTaskBlockedError, TableChangeBlockedError} from "../../src/error/errorHandling";

function blockerMessages(error: Error): string[] {
    return error instanceof ReservationTaskBlockedError
        ? error.blockedHints.map(hint => hint.message)
        : [error.message];
}

dayjs.extend(duration);

class TableWorld extends World {
    readonly tableEvents = new InMemoryEventStore();
    readonly tableView = new TableViewService(this.tableEvents);
    readonly reservationRepository = new InMemoryReservationRepository();
    readonly taskRepository = new InMemoryReservationTaskRepository();
    readonly tableService = new TableService(this.tableEvents, this.tableView, this.reservationRepository);
    readonly reservationTaskService = new ReservationTaskService(this.taskRepository, this.tableView, this.reservationRepository);
    readonly reservationService = new ReservationService(this.reservationRepository, this.tableView, new Default(), this.taskRepository);
    table?: TableDto;
    saved?: Table;
    error?: Error;
    deactivationPreviewCount = 0;
    taskUnderTest?: ReservationTaskEntity;
    reservationUnderTest?: ReservationImpl;
}

setWorldConstructor(TableWorld);

const setupTaskForTable = async (
    world: TableWorld,
    setupStatus: TableSetupStatus,
    taskType: ReservationTaskType,
    reservationId: string,
    reason: string,
    tableName: string
) => {
    const savedTable = await world.tableService.createTable(
        new TableDto({
            minCapacity: 2,
            maxCapacity: 4,
            name: tableName,
            communityTable: false,
            shape: "square",
            isActive: true,
            setupStatus
        })
    );
    world.saved = savedTable;
    world.taskUnderTest = await world.taskRepository.create({
        reservationId,
        tableIds: [savedTable.id],
        taskType,
        reason,
        dueAt: new Date(Date.now() + 1000 * 60 * 60),
        createdBy: "system"
    });
};

Given("a table {string} with minimum capacity {int} and maximum capacity {int} people",
    function (this: TableWorld, name: string, min: number, max: number) {
        this.table = new TableDto({
            minCapacity: min,
            maxCapacity: max,
            name,
            communityTable: false,
            shape: "square",
            isActive: true,
            setupStatus: "UNKNOWN"
        });
    });

When("the table is saved", async function (this: TableWorld) {
    assert.ok(this.table, "A table must be created first");
    try {
        await this.tableService.createTable(this.table);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the table is included in the table inventory with its capacity", async function (this: TableWorld) {
    assert.ifError(this.error);
    assert.ok(this.table);
    const tables = await this.tableService.getAllTables();
    assert.equal(tables.length, 1);
    const saved = tables[0];
    this.saved = saved;
    assert.equal(saved.name, this.table.name);
    assert.equal(saved.minCapacity, this.table.minCapacity);
    assert.equal(saved.maxCapacity, this.table.maxCapacity);
});

Then("the table has an ID", function (this: TableWorld) {
    assert.ok(this.saved && "id" in this.saved);
    assert.equal(typeof this.saved.id, "string");
    assert.ok(this.saved.id);
});

Then("the table is rejected with the error message {string}",
    function (this: TableWorld, message: string) {
        assert.ok(this.error, "Saving the table should have been rejected");
        assert.equal(this.error.message, message);
    });

Then("the table inventory remains empty", async function (this: TableWorld) {
    assert.equal((await this.tableService.getAllTables()).length, 0);
});

Given("an active table has a future reservation", async function (this: TableWorld) {
    const savedTable = await this.tableService.createTable(
        new TableDto({
            minCapacity: 2,
            maxCapacity: 4,
            name: "Window",
            communityTable: false,
            shape: "square",
            isActive: true,
            setupStatus: "SET_UP"
        })
    );
    this.saved = savedTable;

    const futureAt = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();
    await this.reservationRepository.create(
        new ReservationDTO(futureAt, "future@example.com", "Future Guest", 2, [{tableId: savedTable.id}])
    );
});

When("table deactivation is prepared", async function (this: TableWorld) {
    assert.ok(this.saved, "A table with reservation must be configured first");
    const preview = await this.tableService.prepareDeactivation(this.saved.id);
    this.deactivationPreviewCount = preview.affectedReservations.length;
});

Then("the affected reservation is shown for rescheduling", function (this: TableWorld) {
    assert.ok(this.deactivationPreviewCount > 0);
});

const isCommunity = (kind: string) => kind === "community";

const createTableOfKind = async (world: TableWorld, kind: string) => {
    world.saved = await world.tableService.createTable(new TableDto({
        minCapacity: 2,
        maxCapacity: 4,
        name: `${kind} table`,
        communityTable: isCommunity(kind),
        shape: "square",
        isActive: true,
        setupStatus: "SET_UP"
    }));
    return world.saved;
};

Given("a {word} table without future reservations", async function (this: TableWorld, kind: string) {
    await createTableOfKind(this, kind);
});

Given("a {word} table with a future reservation", async function (this: TableWorld, kind: string) {
    const table = await createTableOfKind(this, kind);
    const futureAt = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();
    await this.reservationRepository.create(
        new ReservationDTO(futureAt, "future@example.com", "Future Guest", 2, [{tableId: table.id}])
    );
});

When("the table is switched to a {word} table", async function (this: TableWorld, kind: string) {
    assert.ok(this.saved, "A table must be configured first");
    try {
        await this.tableService.updateTable(this.saved.id, {
            name: this.saved.name,
            isActive: true,
            communityTable: isCommunity(kind),
            reason: "Rearranged dining room"
        });
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the table is (still )a {word} table", async function (this: TableWorld, kind: string) {
    assert.ok(this.saved, "A table must be configured first");
    const table = await this.tableService.getTableById(this.saved.id);
    assert.equal(table.isCommunityTable, isCommunity(kind));
});

Then("the switch is rejected because of {int} affected reservation(s)", function (this: TableWorld, count: number) {
    assert.ok(this.error instanceof TableChangeBlockedError, "The switch should have been rejected");
    assert.match(this.error.message, new RegExp(`because it has ${count} affected reservations`));
});

Given("an unknown table has a clarification task", async function (this: TableWorld) {
    await setupTaskForTable(
        this,
        "UNKNOWN",
        "CLARIFY_TABLE_STATUS",
        "reservation-for-clarification",
        "Clarify setup status before reservation",
        "Unknown Window"
    );
});

Given("a {word} table has a {word} task", async function (this: TableWorld, setupStatus: string, taskType: string) {
    const normalizedTaskType = taskType.toUpperCase() as ReservationTaskType;
    const normalizedStatus = setupStatus.toUpperCase() as TableSetupStatus;
    await setupTaskForTable(
        this,
        normalizedStatus,
        normalizedTaskType,
        `reservation-for-${normalizedTaskType.toLowerCase()}`,
        `${normalizedTaskType} is required before reservation`,
        `${normalizedStatus} table`
    );
});

When("clarification is completed before status change", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest, "A clarification task must be configured first");
    try {
        await this.reservationTaskService.completeTask(this.taskUnderTest.id);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the clarification task is rejected while status is unknown", function (this: TableWorld) {
    assert.ok(this.error, "Task completion should have been rejected");
    assert.deepEqual(blockerMessages(this.error), ["Cannot complete clarification task while table status is UNKNOWN"]);
});

When("the unknown table is marked as set up", async function (this: TableWorld) {
    assert.ok(this.saved, "A table must be configured first");
    await this.tableService.updateTable(this.saved.id, {
        name: this.saved.name,
        isActive: true,
        setupStatus: "SET_UP",
        reason: "Confirmed by staff"
    });
});

When("clarification is completed after status change", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest, "A clarification task must be configured first");
    this.error = undefined;
    try {
        await this.reservationTaskService.completeTask(this.taskUnderTest.id);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the clarification task is completed", async function (this: TableWorld) {
    assert.equal(this.error, undefined);
    assert.ok(this.taskUnderTest, "A clarification task must be configured first");
    const tasks = await this.reservationTaskService.listTasks();
    const task = tasks.find(entry => entry.id === this.taskUnderTest?.id);
    assert.ok(task, "Task must exist");
    assert.equal(task.status, "DONE");
});

Given("a stored table has a preparation task", async function (this: TableWorld) {
    await setupTaskForTable(
        this,
        "STORED",
        "PREPARE_TABLE",
        "reservation-for-preparation",
        "Prepare table before reservation",
        "Stored Window"
    );
});

When("preparation is completed before status change", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest, "A preparation task must be configured first");
    try {
        await this.reservationTaskService.completeTask(this.taskUnderTest.id);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the preparation task is rejected while table is not set up", function (this: TableWorld) {
    assert.ok(this.error, "Task completion should have been rejected");
    assert.deepEqual(blockerMessages(this.error), ["Cannot complete preparation task while table status is not SET_UP"]);
});

When("the stored table is marked as set up", async function (this: TableWorld) {
    assert.ok(this.saved, "A table must be configured first");
    await this.tableService.updateTable(this.saved.id, {
        name: this.saved.name,
        isActive: true,
        setupStatus: "SET_UP",
        reason: "Prepared by service team"
    });
});

When("preparation is completed after status change", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest, "A preparation task must be configured first");
    this.error = undefined;
    try {
        await this.reservationTaskService.completeTask(this.taskUnderTest.id);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the preparation task is completed", async function (this: TableWorld) {
    assert.equal(this.error, undefined);
    assert.ok(this.taskUnderTest, "A preparation task must be configured first");
    const tasks = await this.reservationTaskService.listTasks();
    const task = tasks.find(entry => entry.id === this.taskUnderTest?.id);
    assert.ok(task, "Task must exist");
    assert.equal(task.status, "DONE");
});

Given("a reservation requires {int} combined tables at {int}:{int}", async function (
    this: TableWorld, tableCount: number, hours: number, minutes: number
) {
    await Promise.all(Array.from({length: tableCount}, (_, index) => this.tableService.createTable(new TableDto({
        minCapacity: 1,
        maxCapacity: 2,
        name: `Combination table ${index + 1}`,
        shape: "square",
        setupStatus: "SET_UP"
    }))));

    const at = new Date(2030, 0, 15, hours, minutes);
    this.reservationUnderTest = new ReservationImpl(at, "combination@example.com", "Guest", tableCount * 2);
    await this.reservationService.applyReservation(this.reservationUnderTest);
    const tasks = await this.taskRepository.list();
    this.taskUnderTest = tasks.find(task =>
        task.reservationId === this.reservationUnderTest?.id && task.taskType === "PREPARE_COMBINATION"
    );
    assert.ok(this.taskUnderTest, "A combination task must be created for the reservation");
});

Given("a {string} task exists for that reservation", async function (this: TableWorld, taskType: string) {
    assert.ok(this.reservationUnderTest);
    const tasks = await this.taskRepository.list();
    assert.ok(tasks.some(task => task.reservationId === this.reservationUnderTest?.id && task.taskType === taskType));
});

Given("the task references {int} tables", function (this: TableWorld, tableCount: number) {
    assert.ok(this.taskUnderTest);
    assert.equal(new Set(this.taskUnderTest.tableIds).size, tableCount);
    assert.equal(this.taskUnderTest.tableIds.length, tableCount);
});

Given("one involved table has setup status {string}", async function (this: TableWorld, setupStatus: string) {
    assert.ok(this.taskUnderTest);
    const table = await this.tableView.findTableById(this.taskUnderTest.tableIds[0]);
    assert.ok(table);
    await this.tableService.updateTable(table.id, {
        name: table.name,
        isActive: table.isActive,
        setupStatus,
        reason: "Changed by staff"
    });
});

Given("one involved table is still occupied at task completion time", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest);
    await this.reservationRepository.create(new ReservationDTO(
        this.taskUnderTest.dueAt.toISOString(),
        "occupied@example.com",
        "Other guest",
        2,
        [{tableId: this.taskUnderTest.tableIds[0]}]
    ));
});

Given("all involved tables have setup status {string}", async function (this: TableWorld, setupStatus: string) {
    assert.ok(this.taskUnderTest);
    const tables = await Promise.all(this.taskUnderTest.tableIds.map(id => this.tableView.findTableById(id)));
    assert.ok(tables.length > 0);
    for (const table of tables) {
        assert.ok(table);
        assert.equal(table.setupStatus, setupStatus);
    }
});

Given("all involved tables are free at task completion time", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest);
    const task = this.taskUnderTest;
    const reservations = await this.reservationRepository.read(task.dueAt);
    assert.ok(reservations.every(reservation =>
        reservation.id === task.reservationId ||
        !(reservation.tables ?? []).some(link => task.tableIds.includes(link.tableId))
    ));
});

When("the combination task is completed", async function (this: TableWorld) {
    assert.ok(this.taskUnderTest);
    try {
        await this.reservationTaskService.completeTask(this.taskUnderTest.id);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("completion is rejected with {string}", async function (this: TableWorld, message: string) {
    assert.ok(this.error, "Task completion should have been rejected");
    assert.deepEqual(blockerMessages(this.error), [message]);
    assert.ok(this.taskUnderTest);
    const tasks = await this.taskRepository.list();
    assert.equal(tasks.find(task => task.id === this.taskUnderTest?.id)?.status, "OPEN");
});

Then("the combination task is marked as completed", async function (this: TableWorld) {
    assert.ifError(this.error);
    assert.ok(this.taskUnderTest);
    const tasks = await this.taskRepository.list();
    assert.equal(tasks.find(task => task.id === this.taskUnderTest?.id)?.status, "DONE");
});
