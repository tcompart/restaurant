import {TableDto} from "./table";
import TableInitializationService from "./table.initialization.service";
import {InMemoryEventStore} from "../eventstore/event.store";
import {TableViewService} from "./history/table.view.service";
import {storeTable} from "./table.test.fixture";

describe("table inventory initialization", () => {
    test("imports configured tables into an empty event store exactly once", async () => {
        const eventStore = new InMemoryEventStore();
        const view = new TableViewService(eventStore);
        const service = new TableInitializationService(eventStore);
        const tables = [
            new TableDto({minCapacity: 2, maxCapacity: 4, name: "Fenster", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP"}),
            new TableDto({minCapacity: 1, maxCapacity: 8, name: "Rund", communityTable: true, shape: "round", isActive: false, setupStatus: "STORED"})
        ];

        await service.initializeTables(tables);
        await service.initializeTables(tables);

        expect(await view.getAllTables()).toMatchObject([
            {name: "Fenster", minCapacity: 2, maxCapacity: 4, isCommunityTable: false, setupStatus: "SET_UP"},
            {name: "Rund", minCapacity: 1, maxCapacity: 8, isCommunityTable: true, isActive: false, setupStatus: "STORED"}
        ]);
        expect(await eventStore.readStreams("TABLE")).toEqual([
            expect.objectContaining({eventType: "TABLE_CREATED", createdBy: "initialization"}),
            expect.objectContaining({eventType: "TABLE_CREATED", createdBy: "initialization"})
        ]);
    });

    test("does not replace an existing inventory", async () => {
        const eventStore = new InMemoryEventStore();
        await storeTable(eventStore, {name: "Bestand"});
        await new TableInitializationService(eventStore).initializeTables([new TableDto({minCapacity: 1, maxCapacity: 4, name: "Import"})]);

        expect(await new TableViewService(eventStore).getAllTables()).toMatchObject([{name: "Bestand"}]);
    });

    test("does not write an empty configuration", async () => {
        const eventStore = new InMemoryEventStore();
        const append = jest.spyOn(eventStore, "append");
        await new TableInitializationService(eventStore).initializeTables([]);
        expect(append).not.toHaveBeenCalled();
    });

    test("propagates read and import errors", async () => {
        const eventStore = new InMemoryEventStore();
        const service = new TableInitializationService(eventStore);
        const failure = new Error("Database unavailable");
        jest.spyOn(eventStore, "readStreams").mockRejectedValueOnce(failure);
        await expect(service.initializeTables([new TableDto({})])).rejects.toBe(failure);
        jest.spyOn(eventStore, "append").mockRejectedValueOnce(failure);
        await expect(service.initializeTables([new TableDto({})])).rejects.toBe(failure);
    });
});
