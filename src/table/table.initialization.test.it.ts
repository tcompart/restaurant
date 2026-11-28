import {PrismaClient} from ".prisma/client";
import {TableDto} from "./table";
import {DatabaseTableRepository} from "./table.repository";
import TableInitializationService from "./table.initialization.service";

// This suite deletes the inventory in the explicitly supplied test database.
const databaseUrl = process.env.TABLE_INITIALIZATION_TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("database table inventory initialization", () => {
    const prisma = new PrismaClient({datasourceUrl: databaseUrl});
    const repository = new DatabaseTableRepository(prisma);
    const service = new TableInitializationService(repository);

    beforeEach(async () => {
        await prisma.reservationTable.deleteMany();
        await prisma.table.deleteMany();
    });

    afterAll(async () => {
        try {
            await prisma.reservationTable.deleteMany();
            await prisma.table.deleteMany();
        } finally {
            await prisma.$disconnect();
        }
    });

    test("keeps the existing inventory on subsequent starts", async () => {
        const tables = [new TableDto(1, 4, "A"), new TableDto(2, 8, "B")];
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
        await repository.upsert(new TableDto(1, 2, "Bestand"));
        await service.initializeTables([new TableDto(1, 4, "Import")]);
        expect(await prisma.table.findMany()).toMatchObject([{name: "Bestand"}]);
    });

    test("rolls back the complete import on failure", async () => {
        await expect(service.initializeTables([
            new TableDto(1, 2, "First"),
            new TableDto(1, 2, "x".repeat(256))
        ])).rejects.toThrow();
        expect(await prisma.table.count()).toBe(0);
        await service.initializeTables([new TableDto(1, 2, "Retry")]);
        expect(await prisma.table.count()).toBe(1);
    });
});
