import {
    createTableActivatedEvent,
    createTableCreatedEvent,
    createTableDeactivatedEvent
} from "../table/history/event";
import {DatabaseEventStore, InMemoryEventStore} from "./event.store";
import {ConcurrencyError} from "../error/errorHandling";
import {Prisma} from "@prisma/client";

const created = (tableId: string, occurredAt = new Date("2030-01-01T09:00:00.000Z")) => createTableCreatedEvent(tableId, "system", occurredAt, {
    name: "Tisch", shape: "square", minCapacity: 1, maxCapacity: 4, communityTable: false, isActive: true, setupStatus: "UNKNOWN"
});

describe("EventStore", () => {
    describe("InMemoryEventStore", () => {
        test("assigns incremental versions per stream", async () => {
            const store = new InMemoryEventStore();
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");

            const [first] = await store.append([created("table-1")]);
            const [second] = await store.append([createTableDeactivatedEvent("table-1", "system", occurredAt, "MANUAL_UPDATE")]);
            const [otherTable] = await store.append([created("table-2")]);

            expect(first.version).toBe(1);
            expect(second.version).toBe(2);
            expect(otherTable.version).toBe(1);
        });

        test("rejects events for a stream that was never opened", async () => {
            const store = new InMemoryEventStore();

            await expect(store.append([createTableActivatedEvent("table-1", "system", new Date())]))
                .rejects.toThrow("Table table-1 not found");
        });

        test("rejects opening a stream twice", async () => {
            const store = new InMemoryEventStore();
            await store.append([created("table-1")]);

            await expect(store.append([created("table-1")])).rejects.toThrow("Table table-1 already exists");
        });

        test("appends a batch atomically", async () => {
            const store = new InMemoryEventStore();

            await expect(store.append([
                created("table-1"),
                createTableActivatedEvent("unknown", "system", new Date())
            ])).rejects.toThrow("Table unknown not found");

            await expect(store.readStreams("TABLE")).resolves.toEqual([]);
        });

        test("rejects a batch when the stream moved past the expected version", async () => {
            const store = new InMemoryEventStore();
            await store.append([created("table-1")]);
            await store.append([createTableDeactivatedEvent("table-1", "system", new Date(), "concurrent")]);

            await expect(store.append([createTableActivatedEvent("table-1", "system", new Date())], 1))
                .rejects.toThrow(ConcurrencyError);
            await expect(store.readStream("TABLE", "table-1")).resolves.toHaveLength(2);
        });

        test("numbers all events across streams by position", async () => {
            const store = new InMemoryEventStore();

            await store.append([created("table-1"), created("table-2")]);
            const [third] = await store.append([createTableActivatedEvent("table-1", "system", new Date())]);

            expect(third.position).toBe(3);
            await expect(store.readAll(["TABLE"], 1)).resolves.toEqual([
                expect.objectContaining({streamId: "table-2", position: 2}),
                expect.objectContaining({streamId: "table-1", position: 3})
            ]);
        });

        test("filters events by inclusive from/to bounds", async () => {
            const store = new InMemoryEventStore();
            const at1 = new Date("2030-01-01T10:00:00.000Z");
            const at2 = new Date("2030-01-01T11:00:00.000Z");
            const at3 = new Date("2030-01-01T12:00:00.000Z");

            await store.append([
                created("table-1", at1),
                createTableActivatedEvent("table-1", "system", at2),
                createTableActivatedEvent("table-1", "system", at3)
            ]);

            const result = await store.readStream("TABLE", "table-1", at1, at2);

            expect(result.map(event => event.occurredAt.toISOString())).toEqual([at1.toISOString(), at2.toISOString()]);
        });
    });

    describe("DatabaseEventStore", () => {
        const findFirst = jest.fn();
        const create = jest.fn();
        const findMany = jest.fn();
        const upsertTable = jest.fn();
        const updatePosition = jest.fn();

        const prismaStub: any = {
            eventPosition: {
                update: (...args: unknown[]) => updatePosition(...args)
            },
            event: {
                findFirst: (...args: unknown[]) => findFirst(...args),
                create: (...args: unknown[]) => create(...args),
                findMany: (...args: unknown[]) => findMany(...args)
            },
            table: {
                upsert: (...args: unknown[]) => upsertTable(...args)
            },
            $transaction: (work: (tx: unknown) => Promise<unknown>) => work(prismaStub),
            $disconnect: jest.fn()
        };

        beforeEach(() => {
            findFirst.mockReset();
            create.mockReset();
            findMany.mockReset();
            upsertTable.mockReset();
            updatePosition.mockReset();
            updatePosition.mockImplementation(({data}) => Promise.resolve({id: 1, value: 10 + data.value.increment}));
        });

        test("opening a table stream creates the identity anchor inside the transaction", async () => {
            findFirst.mockResolvedValue(null);
            const store = new DatabaseEventStore(prismaStub);

            const [saved] = await store.append([created("table-1")]);

            expect(saved.version).toBe(1);
            expect(upsertTable).toHaveBeenCalledWith({where: {id: "table-1"}, create: {id: "table-1"}, update: {}});
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({streamType: "TABLE", streamId: "table-1", version: 1, eventType: "TABLE_CREATED"})
            }));
        });

        test("rejects events for a stream that was never opened", async () => {
            findFirst.mockResolvedValue(null);
            const store = new DatabaseEventStore(prismaStub);

            await expect(store.append([createTableActivatedEvent("table-1", "system", new Date())]))
                .rejects.toThrow("Table table-1 not found");
            expect(create).not.toHaveBeenCalled();
        });

        test("rejects a batch when the stream moved past the expected version", async () => {
            findFirst.mockResolvedValue({version: 2});
            const store = new DatabaseEventStore(prismaStub);

            await expect(store.append([createTableActivatedEvent("table-1", "system", new Date())], 1))
                .rejects.toThrow(ConcurrencyError);
            expect(create).not.toHaveBeenCalled();
        });

        test("reports a concurrent writer on the same version as conflict", async () => {
            findFirst.mockResolvedValue({version: 1});
            create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError(
                "Unique constraint failed on the fields: (`streamType`,`streamId`,`version`)",
                {code: "P2002", clientVersion: "test"}
            ));
            const store = new DatabaseEventStore(prismaStub);

            await expect(store.append([createTableActivatedEvent("table-1", "system", new Date())], 1))
                .rejects.toThrow(ConcurrencyError);
        });

        test("computes the next version from the latest event of the same stream", async () => {
            findFirst.mockResolvedValue({version: 2});
            create.mockResolvedValue({});
            const store = new DatabaseEventStore(prismaStub);

            const [saved] = await store.append([createTableActivatedEvent("table-1", "system", new Date())]);

            expect(saved.version).toBe(3);
            expect(findFirst).toHaveBeenCalledWith({
                where: {streamType: "TABLE", streamId: "table-1"},
                orderBy: {version: "desc"},
                select: {version: true}
            });
            expect(upsertTable).not.toHaveBeenCalled();
        });

        test("reserves the positions of a batch from the counter row", async () => {
            findFirst.mockResolvedValue(null);
            const store = new DatabaseEventStore(prismaStub);

            const saved = await store.append([created("table-1"), createTableActivatedEvent("table-1", "system", new Date())]);

            expect(updatePosition).toHaveBeenCalledWith({where: {id: 1}, data: {value: {increment: 2}}});
            expect(saved.map(event => event.position)).toEqual([11, 12]);
            expect(create).toHaveBeenLastCalledWith(expect.objectContaining({data: expect.objectContaining({position: 12, version: 2})}));
        });

        test("keeps a provided version", async () => {
            findFirst.mockResolvedValue({version: 99});
            create.mockResolvedValue({});
            const store = new DatabaseEventStore(prismaStub);

            const [saved] = await store.append([{...createTableActivatedEvent("table-1", "system", new Date()), version: 7}]);

            expect(saved.version).toBe(7);
            expect(create).toHaveBeenCalledWith(expect.objectContaining({data: expect.objectContaining({version: 7})}));
        });

        test("reads one stream within the given period", async () => {
            const at = new Date("2030-01-01T10:00:00.000Z");
            findMany.mockResolvedValue([{
                streamType: "TABLE", streamId: "table-1", version: 1, position: 4, eventType: "TABLE_ACTIVATED",
                payload: null, createdAt: at, createdBy: "system", occurredAt: at, reason: null
            }]);
            const store = new DatabaseEventStore(prismaStub);
            const from = new Date("2030-01-01T00:00:00.000Z");
            const to = new Date("2030-01-02T00:00:00.000Z");

            const events = await store.readStream("TABLE", "table-1", from, to);

            expect(findMany).toHaveBeenCalledWith({
                where: {streamType: "TABLE", streamId: "table-1", occurredAt: {gte: from, lte: to}},
                orderBy: {version: "asc"}
            });
            expect(events).toEqual([{
                streamType: "TABLE", streamId: "table-1", version: 1, position: 4, eventType: "TABLE_ACTIVATED",
                payload: {}, createdAt: at, createdBy: "system", occurredAt: at, reason: undefined
            }]);
        });

        test("reads all events of the given stream types after a position", async () => {
            findMany.mockResolvedValue([]);
            const store = new DatabaseEventStore(prismaStub);

            await store.readAll(["TABLE"], 7);

            expect(findMany).toHaveBeenCalledWith({
                where: {streamType: {in: ["TABLE"]}, position: {gt: 7}},
                orderBy: {position: "asc"}
            });
        });

        test("rejects stored events of an unknown stream type", async () => {
            const at = new Date();
            findMany.mockResolvedValue([{
                streamType: "UNKNOWN", streamId: "x", version: 1, eventType: "X",
                payload: {}, createdAt: at, createdBy: "system", occurredAt: at, reason: null
            }]);
            const store = new DatabaseEventStore(prismaStub);

            await expect(store.readStreams("TABLE")).rejects.toThrow("Unknown stream type: UNKNOWN");
        });
    });
});
