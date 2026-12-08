import {TableDto} from "./table";
import {DatabaseTableRepository} from "./table.repository";
import TableInitializationService from "./table.initialization.service";
import {createPrismaClient} from "../prisma/client";

// This suite is destructive and therefore relies on the isolated integration-test database.
describe("database table inventory initialization", () => {
    const prisma = createPrismaClient(process.env.TABLE_INITIALIZATION_TEST_DATABASE_URL);
    const repository = new DatabaseTableRepository(prisma);
    const service = new TableInitializationService(repository);

    beforeEach(async () => {
        await prisma.reservationTaskTable.deleteMany();
        await prisma.reservationTable.deleteMany();
        await prisma.table.deleteMany();
    });

    afterAll(async () => {
        try {
            await prisma.reservationTaskTable.deleteMany();
            await prisma.reservationTable.deleteMany();
            await prisma.table.deleteMany();
        } finally {
            await prisma.$disconnect();
        }
    });

    test("keeps the existing inventory on subsequent starts", async () => {
        const tables = [new TableDto({minCapacity: 1, maxCapacity: 4, name: "A"}), new TableDto({minCapacity: 2, maxCapacity: 8, name: "B"})];
        await service.initializeTables(tables);
        expect(await prisma.table.count()).toBe(2);
        const ids = (await prisma.table.findMany()).map(table => table.id).sort((left, right) => left.localeCompare(right));
        await service.initializeTables(tables);
        expect((await prisma.table.findMany()).map(table => table.id).sort((left, right) => left.localeCompare(right))).toEqual(ids);
        await prisma.table.deleteMany();
        await service.initializeTables(tables);
        expect(await prisma.table.count()).toBe(2);
    });

    test("preserves an existing inventory", async () => {
        await repository.upsert(new TableDto({minCapacity: 1, maxCapacity: 2, name: "Bestand"}));
        await service.initializeTables([new TableDto({minCapacity: 1, maxCapacity: 4, name: "Import"})]);
        expect(await prisma.table.findMany()).toMatchObject([{name: "Bestand"}]);
    });

    test("rolls back the complete import on failure", async () => {
        await expect(service.initializeTables([
            new TableDto({minCapacity: 1, maxCapacity: 2, name: "First"}),
            new TableDto({minCapacity: 1, maxCapacity: 2, name: "x".repeat(256)})
        ])).rejects.toThrow();
        expect(await prisma.table.count()).toBe(0);
        await service.initializeTables([new TableDto({minCapacity: 1, maxCapacity: 2, name: "Retry"})]);
        expect(await prisma.table.count()).toBe(1);
    });
});
