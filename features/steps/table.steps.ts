import {Given, Then, When, setWorldConstructor, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {InMemoryTableRepository} from "../../src/table/table.repository";
import TableService from "../../src/table/table.service";
import Table, {TableDto, TableSetupStatus} from "../../src/table/table";
import {ReservationDTO} from "../../src/reservation/reservation";
import {InMemoryReservationTaskRepository} from "../../src/reservationTask/reservation.task.repository";
import {ReservationTaskEntity, ReservationTaskType} from "../../src/reservationTask/reservationTask";
import {Default} from "../../src/configuration/configuration";
import {InMemoryReservationRepository} from "../../src/reservation/reservation.repository";
import ReservationTaskService from "../../src/reservationTask/reservation.task.service";

dayjs.extend(duration);

class TableWorld extends World {
    readonly tableRepository = new InMemoryTableRepository();
    readonly reservationRepository = new InMemoryReservationRepository();
    readonly taskRepository = new InMemoryReservationTaskRepository();
    readonly tableService = new TableService(this.tableRepository, new Default(), this.reservationRepository, this.taskRepository);
    readonly reservationTaskService = new ReservationTaskService(this.taskRepository, this.tableRepository);
    table?: TableDto;
    saved?: Table;
    error?: Error;
    deactivationPreviewCount = 0;
    taskUnderTest?: ReservationTaskEntity;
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
    const savedTable = await world.tableService.saveTable(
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
        this.table = new TableDto({minCapacity: min, maxCapacity: max, name, communityTable: false, shape: "square", isActive: true, setupStatus: "UNKNOWN"});
    });

When("the table is saved", async function (this: TableWorld) {
    assert.ok(this.table, "A table must be created first");
    try {
        await this.tableService.saveTable(this.table);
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
    const savedTable = await this.tableService.saveTable(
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
    assert.equal(this.error.message, "Cannot complete clarification task while table status is UNKNOWN");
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
    assert.equal(this.error.message, "Cannot complete preparation task while table status is not SET_UP");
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

