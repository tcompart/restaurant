import {Given, Then, When, setWorldConstructor, World} from "@cucumber/cucumber";
import {strict as assert} from "node:assert";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {Default} from "../../src/reservation/configuration";
import {InMemoryTableRepository} from "../../src/table/table.repository";
import TableService from "../../src/table/table.service";
import Table, {TableDto} from "../../src/table/table";
import {FakeDatabase} from "../../src/reservation/fake-database";
import {ReservationDTO} from "../../src/reservation/reservation.dto";

dayjs.extend(duration);

class TableWorld extends World {
    readonly tableRepository = new InMemoryTableRepository();
    readonly reservationRepository = new FakeDatabase();
    readonly service = new TableService(this.tableRepository, new Default(), this.reservationRepository);
    table?: TableDto;
    saved?: Table;
    error?: Error;
    deactivationPreviewCount = 0;
}

setWorldConstructor(TableWorld);

Given("a table {string} with minimum capacity {int} and maximum capacity {int} people",
    function (this: TableWorld, name: string, min: number, max: number) {
        this.table = new TableDto({minCapacity: min, maxCapacity: max, name, communityTable: false, shape: "square", isActive: true, setupStatus: "UNKNOWN"});
    });

When("the table is saved", async function (this: TableWorld) {
    assert.ok(this.table, "A table must be created first");
    try {
        await this.service.saveTable(this.table);
    } catch (error) {
        if (!(error instanceof Error)) throw error;
        this.error = error;
    }
});

Then("the table is included in the table inventory with its capacity", async function (this: TableWorld) {
    assert.ifError(this.error);
    assert.ok(this.table);
    const tables = await this.service.getAllTables();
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
    assert.equal((await this.service.getAllTables()).length, 0);
});

Given("an active table has a future reservation", async function (this: TableWorld) {
    const savedTable = await this.service.saveTable(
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
    const preview = await this.service.prepareDeactivation(this.saved.id);
    this.deactivationPreviewCount = preview.affectedReservations.length;
});

Then("the affected reservation is shown for rescheduling", function (this: TableWorld) {
    assert.ok(this.deactivationPreviewCount > 0);
});

