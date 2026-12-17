import {createPrismaClient} from "../../prisma/client";
import {
    createTableActivatedEvent, createTableCreatedEvent,
    createTableSetupStatusChangedEvent
} from "./event";
import {DatabaseEventRepository} from "./event.repository";
import {randomUUID} from "node:crypto";
import {TableConcurrencyError} from "../../error/errorHandling";

const prisma = createPrismaClient();
const repository = new DatabaseEventRepository(prisma);

async function createTableForHistory(nameSuffix: string): Promise<string> {
    const event = await repository.appendEvent(createTableCreatedEvent(
        `table-${nameSuffix}-${randomUUID()}`,
         "system",
         new Date(),
         {
            name: `History ${nameSuffix}`,
            shape: "square",
            minCapacity: 2,
            maxCapacity: 4,
            communityTable: false,
            isActive: true,
            setupStatus: "UNKNOWN"
        }, nameSuffix)
    );
    return event.tableId;
}

describe("DatabaseEventRepository", () => {
    const createdTableIds: string[] = [];

    afterEach(async () => {
        if (createdTableIds.length === 0) {
            return;
        }
        await prisma.tableHistory.deleteMany({
            where: {tableId: {in: createdTableIds}}
        });
        await prisma.table.deleteMany({
            where: {id: {in: createdTableIds}}
        });
        createdTableIds.length = 0;
    });

    afterAll(async () => {
        await prisma.$disconnect();
    });

    test("appends and reads back events ordered by version", async () => {
        const tableId = await createTableForHistory("ordered");
        createdTableIds.push(tableId);

        const first = await repository.appendEvent(
            createTableActivatedEvent(
                tableId,
                "system",
                new Date("2030-01-15T10:00:00.000Z")
            )
        );
        const second = await repository.appendEvent(
            createTableSetupStatusChangedEvent(
                tableId,
                "system",
                new Date("2030-01-15T10:05:00.000Z"),
                {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"},
                "RESTORED"
            )
        );

        expect(first.version).toBe(2);
        expect(second.version).toBe(3);

        const events = await repository.getEventsById(tableId);

        expect(events).toHaveLength(3);
        expect(events[0]).toMatchObject({
           eventType: "TABLE_CREATED",
           tableId,
           version: 1,
           payload: expect.objectContaining({
               name: expect.stringContaining("ordered"),
               shape: "square",
               minCapacity: 2,
               maxCapacity: 4,
               communityTable: false,
               isActive: true,
               setupStatus: "UNKNOWN"
           })
        });
        expect(events[1]).toMatchObject({
            eventType: "TABLE_ACTIVATED",
            tableId,
            version: 2,
            payload: {isActive: true}
        });
        expect(events[2]).toMatchObject({
            eventType: "TABLE_SETUP_STATUS_CHANGED",
            tableId,
            version: 3,
            payload: {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"}
        });
    });

    test("respects explicit version and keeps date range filtering inclusive", async () => {
        const tableId = await createTableForHistory("version-filter");
        createdTableIds.push(tableId);

        const at1 = new Date("2030-01-15T10:00:00.000Z");
        const at2 = new Date("2030-01-15T10:10:00.000Z");
        const at3 = new Date("2030-01-15T10:20:00.000Z");

        await repository.appendEvent({
            ...createTableActivatedEvent(tableId, "system", at1),
            version: 7
        });
        await repository.appendEvent(
            createTableSetupStatusChangedEvent(
                tableId,
                "system",
                at2,
                {oldSetupStatus: "UNKNOWN", newSetupStatus: "BROKEN"},
                "BROKEN"
            )
        );
        await repository.appendEvent(
            createTableSetupStatusChangedEvent(
                tableId,
                "system",
                at3,
                {oldSetupStatus: "BROKEN", newSetupStatus: "SET_UP"},
                "RESTORED"
            )
        );

        const filtered = await repository.getEventsById(tableId, at2, at3);

        expect(filtered).toHaveLength(2);
        expect(filtered.map(event => event.version)).toEqual([8, 9]);
        expect(filtered.map(event => event.occurredAt.toISOString())).toEqual([
            at2.toISOString(),
            at3.toISOString()
        ]);
    });

    test("lets only one of two concurrent writers on the same version succeed", async () => {
        const tableId = await createTableForHistory("concurrent");
        createdTableIds.push(tableId);

        const results = await Promise.allSettled([
            repository.append([createTableActivatedEvent(tableId, "first", new Date())], 1),
            repository.append([createTableActivatedEvent(tableId, "second", new Date())], 1)
        ]);

        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(results.find(result => result.status === "rejected")).toMatchObject({
            reason: expect.any(TableConcurrencyError)
        });
        await expect(repository.getEventsById(tableId)).resolves.toHaveLength(2);
    });
});
