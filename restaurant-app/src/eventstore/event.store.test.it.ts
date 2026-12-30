import {createPrismaClient} from "../prisma/client";
import {
    createTableActivatedEvent, createTableCreatedEvent,
    createTableSetupStatusChangedEvent
} from "../table/history/event";
import {DatabaseEventStore} from "./event.store";
import {randomUUID} from "node:crypto";
import {ConcurrencyError} from "../error/errorHandling";

const prisma = createPrismaClient();
const store = new DatabaseEventStore(prisma);

async function createTableForHistory(nameSuffix: string): Promise<string> {
    const [event] = await store.append([createTableCreatedEvent(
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
    ]);
    return event.streamId;
}

describe("DatabaseEventStore", () => {
    const createdTableIds: string[] = [];

    afterEach(async () => {
        if (createdTableIds.length === 0) {
            return;
        }
        await prisma.event.deleteMany({
            where: {streamType: "TABLE", streamId: {in: createdTableIds}}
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

        const [first] = await store.append([
            createTableActivatedEvent(
                tableId,
                "system",
                new Date("2030-01-15T10:00:00.000Z")
            )
        ]);
        const [second] = await store.append([
            createTableSetupStatusChangedEvent(
                tableId,
                "system",
                new Date("2030-01-15T10:05:00.000Z"),
                {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"},
                "RESTORED"
            )
        ]);

        expect(first.version).toBe(2);
        expect(second.version).toBe(3);

        const events = await store.readStream("TABLE", tableId);

        expect(events).toHaveLength(3);
        expect(events[0]).toMatchObject({
           eventType: "TABLE_CREATED",
           streamId: tableId,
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
            streamId: tableId,
            version: 2,
            payload: {isActive: true}
        });
        expect(events[2]).toMatchObject({
            eventType: "TABLE_SETUP_STATUS_CHANGED",
            streamId: tableId,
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

        await store.append([{
            ...createTableActivatedEvent(tableId, "system", at1),
            version: 7
        }]);
        await store.append([
            createTableSetupStatusChangedEvent(
                tableId,
                "system",
                at2,
                {oldSetupStatus: "UNKNOWN", newSetupStatus: "BROKEN"},
                "BROKEN"
            ),
            createTableSetupStatusChangedEvent(
                tableId,
                "system",
                at3,
                {oldSetupStatus: "BROKEN", newSetupStatus: "SET_UP"},
                "RESTORED"
            )
        ]);

        const filtered = await store.readStream("TABLE", tableId, at2, at3);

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
            store.append([createTableActivatedEvent(tableId, "first", new Date())], 1),
            store.append([createTableActivatedEvent(tableId, "second", new Date())], 1)
        ]);

        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(results.find(result => result.status === "rejected")).toMatchObject({
            reason: expect.any(ConcurrencyError)
        });
        await expect(store.readStream("TABLE", tableId)).resolves.toHaveLength(2);
    });

    test("gives concurrent appends to different streams distinct, consecutive positions", async () => {
        const tableIds = await Promise.all(["p1", "p2", "p3"].map(createTableForHistory));
        createdTableIds.push(...tableIds);

        const appended = await Promise.all(tableIds.map(tableId =>
            store.append([createTableActivatedEvent(tableId, "system", new Date())])));

        const positions = appended.flat().map(event => event.position ?? 0).sort((left, right) => left - right);
        expect(positions).toEqual([positions[0], positions[0] + 1, positions[0] + 2]);
        const readBack = (await store.readAll(["TABLE"], positions[0] - 1)).filter(event => tableIds.includes(event.streamId));
        expect(readBack.map(event => event.position)).toEqual(positions);
    });
});
