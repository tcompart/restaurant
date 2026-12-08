import {DatabaseTableRepository, InMemoryTableRepository} from "./table.repository";
import {TableDto, TableEntity} from "./table";
import {createPrismaClient} from "../prisma/client";


describe('TableRepository', () => {

    describe('InMemory', () => {
        const repository = new InMemoryTableRepository();

        test('upsert and getById', async () => {
            const table = new TableEntity(2, 4, "Test Table", false, "square", true, "SET_UP");
            const savedTable = await repository.upsert(table);

            expect(savedTable.id).toBeDefined();
            expect(savedTable.name).toBe("Test Table");
            expect(savedTable.minCapacity).toBe(2);
            expect(savedTable.maxCapacity).toBe(4);
            expect(savedTable.isCommunityTable).toBe(false);
            expect(savedTable.shape).toBe("square");
            expect(savedTable.isActive).toBe(true);
            expect(savedTable.setupStatus).toBe("SET_UP");
        });

        test('inmemory should behave like db repository', async () => {
            const db = new DatabaseTableRepository();
            const inMemory = new InMemoryTableRepository();
            try {
                const tableDto = new TableDto({minCapacity: 2, maxCapacity: 4, name: "Terrasse", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP"});
                const dbEntity = await db.upsert(tableDto);
                const inMemoryEntity = await inMemory.upsert(tableDto);

                const dbTable = await db.getById(dbEntity.id);
                const inMemoryTable = await inMemory.getById(inMemoryEntity.id);

                expect(dbTable).not.toBeNull();
                expect(inMemoryTable).not.toBeNull();
                if (dbTable && inMemoryTable) {
                    expect(dbTable.name).toBe(inMemoryTable.name);
                    expect(dbTable.minCapacity).toBe(inMemoryTable.minCapacity);
                    expect(dbTable.maxCapacity).toBe(inMemoryTable.maxCapacity);
                    expect(dbTable.isCommunityTable).toBe(inMemoryTable.isCommunityTable);
                    expect(dbTable.shape).toBe(inMemoryTable.shape);
                    expect(dbTable.isActive).toBe(inMemoryTable.isActive);
                    expect(dbTable.setupStatus).toBe(inMemoryTable.setupStatus);
                } else {
                    throw new Error("One or all of the tables is null");
                }

                await expect(db.getAll()).resolves.toContainEqual(dbTable);
                await expect(inMemory.getAll()).resolves.toContainEqual(inMemoryTable);
            } finally {
                await db.disconnect();
            }
        });

        test('getAll returns all tables', async () => {
            await repository.upsert(new TableDto({minCapacity: 1, maxCapacity: 4, name: "Table 1"}));
            const tables = await repository.getAll();
            expect(tables.length).toBeGreaterThan(0);
        });

        test('getById returns null for non-existing table', async () => {
            const table = await repository.getById("non-existing-id");
            expect(table).toBeNull();
        });

        test('created table has an id and keeps the id', async () => {
            const table = new TableEntity(2, 4, "Test Table", false, "square", true, "SET_UP");
            const savedTable = await repository.upsert(table);
            expect(savedTable.id).toBeDefined();
            const fetchedTable = await repository.getById(savedTable.id);
            expect(fetchedTable).not.toBeNull();
            if (fetchedTable) {
                expect(fetchedTable.id).toBe(savedTable.id);
            }
        });

    });

    describe('Postgres', () => {
        const repository = new DatabaseTableRepository();
        const prisma = createPrismaClient();

        afterAll(async () => {
            try {
                await prisma.reservationTaskTable.deleteMany();
                await repository.deleteAll();
            } finally {
                await prisma.$disconnect();
                await repository.disconnect();
            }
        });

        test('upsert and getById', async () => {

            const table = new TableEntity(2, 4, "Test Table", false, "square", true, "SET_UP");
            const savedTable = await repository.upsert(table);

            expect(savedTable.id).toBeDefined();
            expect(savedTable.name).toBe("Test Table");
            expect(savedTable.minCapacity).toBe(2);
            expect(savedTable.maxCapacity).toBe(4);
            expect(savedTable.isCommunityTable).toBe(false);
            expect(savedTable.shape).toBe("square");
            expect(savedTable.isActive).toBe(true);
            expect(savedTable.setupStatus).toBe("SET_UP");

            const fetchedTable = await repository.getById(savedTable.id);
            expect(fetchedTable).not.toBeNull();
            if (fetchedTable) {
                expect(fetchedTable.id).toBe(savedTable.id);
                expect(fetchedTable.name).toBe("Test Table");
                expect(fetchedTable.minCapacity).toBe(2);
                expect(fetchedTable.maxCapacity).toBe(4);
                expect(fetchedTable.isCommunityTable).toBe(false);
                expect(fetchedTable.shape).toBe("square");
                expect(fetchedTable.isActive).toBe(true);
                expect(fetchedTable.setupStatus).toBe("SET_UP");
            }
        });

        // noinspection DuplicatedCode because we have to test postgres as well
        test('getAll returns all tables', async () => {
            await repository.upsert(new TableDto({minCapacity: 1, maxCapacity: 4, name: "Table 1"}));
            const tables = await repository.getAll();
            expect(tables.length).toBeGreaterThan(0);
        });

        // noinspection DuplicatedCode because we have to test postgres as well
        test('getById returns null for non-existing table', async () => {
            const table = await repository.getById("non-existing-id");
            expect(table).toBeNull();
        });
    });
});