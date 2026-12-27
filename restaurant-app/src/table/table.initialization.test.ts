import {TableDto} from "./table";
import TableInitializationService from "./table.initialization.service";
import {InMemoryEventStore} from "./history/event.repository";
import {TableViewService} from "./history/table.view.service";
import {storeTable} from "./table.test.fixture";
import {createTableCreatedEvent} from "./history/event";
import TableService from "./table.service";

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
        expect(await eventStore.getEvents()).toEqual([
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

    test("replays legacy events with shape defaults and retains explicit dimensions after changes", async () => {
        const eventStore = new InMemoryEventStore();
        const view = new TableViewService(eventStore);
        await eventStore.append([createTableCreatedEvent("legacy", "system", new Date(), {
            name: "Rund", shape: "round", minCapacity: 1, maxCapacity: 4,
            communityTable: false, isActive: true, setupStatus: "UNKNOWN"
        })]);
        const service = new TableService(eventStore, view);
        const custom = await service.createTable(new TableDto({
            name: "Individuell", shape: "rectangle", width: 150, depth: 90, height: 74
        }));
        await service.updateTable(custom.id, {name: "Umbenannt", isActive: true, reason: "Umbenennung"});

        expect(await view.getTableById("legacy")).toMatchObject({width: 100, depth: 100, height: 75});
        expect(await view.getTableById(custom.id)).toMatchObject({name: "Umbenannt", width: 150, depth: 90, height: 74});
    });

    test("rejects incomplete dimensions in an event instead of inventing missing values", async () => {
        const eventStore = new InMemoryEventStore();
        await eventStore.append([createTableCreatedEvent("bad", "system", new Date(), {
            name: "Tisch", shape: "square", width: 100, minCapacity: 1, maxCapacity: 4,
            communityTable: false, isActive: true, setupStatus: "UNKNOWN"
        })]);
        await expect(new TableViewService(eventStore).getTableById("bad")).rejects.toThrow("Invalid dimensions");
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
        jest.spyOn(eventStore, "getEvents").mockRejectedValueOnce(failure);
        await expect(service.initializeTables([new TableDto({})])).rejects.toBe(failure);
        jest.spyOn(eventStore, "append").mockRejectedValueOnce(failure);
        await expect(service.initializeTables([new TableDto({})])).rejects.toBe(failure);
    });
});
