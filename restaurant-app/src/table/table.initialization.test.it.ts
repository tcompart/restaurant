import {TableDto} from "./table";
import TableInitializationService from "./table.initialization.service";
import {createPrismaClient} from "../prisma/client";
import {DatabaseEventRepository} from "./history/event.repository";
import {TableViewService} from "./history/table.view.service";
import {deleteAllTables, saveTable} from "./table.test.fixture";
import {createTableCreatedEvent} from "./history/event";

// This suite is destructive and therefore relies on the isolated integration-test database.
describe("database table inventory initialization", () => {
    const prisma = createPrismaClient(process.env.TABLE_INITIALIZATION_TEST_DATABASE_URL);
    const eventStore = new DatabaseEventRepository(prisma);
    const view = new TableViewService(eventStore);
    const service = new TableInitializationService(eventStore);

    const tableIds = async () => (await prisma.table.findMany()).map(table => table.id).sort((left, right) => left.localeCompare(right));

    beforeEach(async () => {
        await deleteAllTables(prisma);
    });

    afterAll(async () => {
        try {
            await deleteAllTables(prisma);
        } finally {
            await prisma.$disconnect();
        }
    });

    test("keeps the existing inventory on subsequent starts", async () => {
        const tables = [new TableDto({minCapacity: 1, maxCapacity: 4, name: "A"}), new TableDto({minCapacity: 2, maxCapacity: 8, name: "B"})];
        await service.initializeTables(tables);
        expect(await prisma.table.count()).toBe(2);
        expect(await prisma.tableHistory.count({where: {eventType: "TABLE_CREATED"}})).toBe(2);
        const ids = await tableIds();

        await service.initializeTables(tables);
        expect(await tableIds()).toEqual(ids);

        await deleteAllTables(prisma);
        await service.initializeTables([new TableDto({minCapacity: 1, maxCapacity: 4, name: "A"}), new TableDto({minCapacity: 2, maxCapacity: 8, name: "B"})]);
        expect(await prisma.table.count()).toBe(2);
    });

    test("preserves an existing inventory", async () => {
        await saveTable(eventStore, new TableDto({minCapacity: 1, maxCapacity: 2, name: "Bestand"}));
        await service.initializeTables([new TableDto({minCapacity: 1, maxCapacity: 4, name: "Import"})]);
        expect(await view.getAllTables()).toMatchObject([{name: "Bestand"}]);
    });

    test("replays legacy dimensions and persists explicit dimensions in PostgreSQL", async () => {
        await eventStore.append([createTableCreatedEvent("legacy-qa", "system", new Date(), {
            name: "Rund", shape: "round", minCapacity: 1, maxCapacity: 4,
            communityTable: false, isActive: true, setupStatus: "UNKNOWN"
        })]);
        const custom = new TableDto({name: "Individuell", shape: "rectangle", width: 150, depth: 90, height: 74});
        await saveTable(eventStore, custom);

        expect(await view.getTableById("legacy-qa")).toMatchObject({width: 100, depth: 100, height: 75});
        expect(await view.getTableById(custom.id)).toMatchObject({width: 150, depth: 90, height: 74});
    });

    test("rejects an invalid import completely", async () => {
        await expect(service.initializeTables([
            new TableDto({minCapacity: 1, maxCapacity: 2, name: "First"}),
            new TableDto({minCapacity: 1, maxCapacity: 2, name: "x".repeat(256)})
        ])).rejects.toThrow("must not exceed 255 characters");
        expect(await prisma.table.count()).toBe(0);
        await service.initializeTables([new TableDto({minCapacity: 1, maxCapacity: 2, name: "Retry"})]);
        expect(await prisma.table.count()).toBe(1);
    });

    test("rolls back the complete batch when the database rejects one event", async () => {
        const duplicate = new TableDto({minCapacity: 1, maxCapacity: 2, name: "Doppelt"});
        await expect(service.initializeTables([
            new TableDto({minCapacity: 1, maxCapacity: 2, name: "First"}),
            duplicate,
            duplicate
        ])).rejects.toThrow(`Table ${duplicate.id} already exists`);
        expect(await prisma.table.count()).toBe(0);
        expect(await prisma.tableHistory.count()).toBe(0);
    });
});
