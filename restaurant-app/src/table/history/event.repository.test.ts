import {
    createTableActivatedEvent,
    createTableCreatedEvent,
    createTableDeactivatedEvent
} from "./event";
import {DatabaseEventRepository, InMemoryEventStore} from "./event.repository";
import {TableConcurrencyError} from "../../error/errorHandling";
import {Prisma} from "@prisma/client";

const created = (tableId: string, occurredAt = new Date("2030-01-01T09:00:00.000Z")) => createTableCreatedEvent(tableId, "system", occurredAt, {
    name: "Tisch", shape: "square", minCapacity: 1, maxCapacity: 4, communityTable: false, isActive: true, setupStatus: "UNKNOWN"
});

describe("EventRepository", () => {
    describe("InMemoryEventStore", () => {
        test("assigns incremental versions per table", async () => {
            const store = new InMemoryEventStore();
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");

            const first = await store.appendEvent(created("table-1"));
            const second = await store.appendEvent(
                createTableDeactivatedEvent("table-1", "system", occurredAt, "MANUAL_UPDATE")
            );
            const otherTable = await store.appendEvent(created("table-2"));

            expect(first.version).toBe(1);
            expect(second.version).toBe(2);
            expect(otherTable.version).toBe(1);
        });

        test("rejects events for a table that was never created", async () => {
            const store = new InMemoryEventStore();

            await expect(store.appendEvent(createTableActivatedEvent("table-1", "system", new Date())))
                .rejects.toThrow("Table table-1 not found");
        });

        test("rejects creating a table twice", async () => {
            const store = new InMemoryEventStore();
            await store.appendEvent(created("table-1"));

            await expect(store.appendEvent(created("table-1"))).rejects.toThrow("Table table-1 already exists");
        });

        test("appends a batch atomically", async () => {
            const store = new InMemoryEventStore();

            await expect(store.append([
                created("table-1"),
                createTableActivatedEvent("unknown", "system", new Date())
            ])).rejects.toThrow("Table unknown not found");

            await expect(store.getEvents()).resolves.toEqual([]);
        });

        test("rejects a batch when the stream moved past the expected version", async () => {
            const store = new InMemoryEventStore();
            await store.appendEvent(created("table-1"));
            await store.appendEvent(createTableDeactivatedEvent("table-1", "system", new Date(), "concurrent"));

            await expect(store.append([createTableActivatedEvent("table-1", "system", new Date())], 1))
                .rejects.toThrow(TableConcurrencyError);
            await expect(store.getEventsById("table-1")).resolves.toHaveLength(2);
        });

        test("filters events by inclusive from/to bounds", async () => {
            const store = new InMemoryEventStore();
            const at1 = new Date("2030-01-01T10:00:00.000Z");
            const at2 = new Date("2030-01-01T11:00:00.000Z");
            const at3 = new Date("2030-01-01T12:00:00.000Z");

            await store.appendEvent(created("table-1", at1));
            await store.appendEvent(createTableActivatedEvent("table-1", "system", at2));
            await store.appendEvent(createTableActivatedEvent("table-1", "system", at3));

            const result = await store.getEventsById("table-1", at1, at2);

            expect(result).toHaveLength(2);
            expect(result.map(event => event.occurredAt.toISOString())).toEqual([
                at1.toISOString(),
                at2.toISOString()
            ]);
        });
    });

    describe("DatabaseEventRepository", () => {
        const findFirst = jest.fn();
        const create = jest.fn();
        const findMany = jest.fn();
        const upsertTable = jest.fn();

        const prismaStub: any = {
            tableHistory: {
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
        });

        test("TABLE_CREATED creates the identity anchor inside the transaction", async () => {
            findFirst.mockResolvedValue(null);
            const repository = new DatabaseEventRepository(prismaStub);

            const saved = await repository.appendEvent(created("table-1"));

            expect(saved.version).toBe(1);
            expect(upsertTable).toHaveBeenCalledWith({where: {id: "table-1"}, create: {id: "table-1"}, update: {}});
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({tableId: "table-1", version: 1, eventType: "TABLE_CREATED"})
            }));
        });

        test("rejects events for a table without stream", async () => {
            findFirst.mockResolvedValue(null);
            const repository = new DatabaseEventRepository(prismaStub);

            await expect(repository.appendEvent(createTableActivatedEvent("table-1", "system", new Date())))
                .rejects.toThrow("Table table-1 not found");
            expect(create).not.toHaveBeenCalled();
        });

        test("rejects a batch when the stream moved past the expected version", async () => {
            findFirst.mockResolvedValue({version: 2});
            const repository = new DatabaseEventRepository(prismaStub);

            await expect(repository.append([createTableActivatedEvent("table-1", "system", new Date())], 1))
                .rejects.toThrow(TableConcurrencyError);
            expect(create).not.toHaveBeenCalled();
        });

        test("reports a concurrent writer on the same version as conflict", async () => {
            findFirst.mockResolvedValue({version: 1});
            create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError(
                "Unique constraint failed on the fields: (`tableId`,`version`)",
                {code: "P2002", clientVersion: "test"}
            ));
            const repository = new DatabaseEventRepository(prismaStub);

            await expect(repository.append([createTableActivatedEvent("table-1", "system", new Date())], 1))
                .rejects.toThrow(TableConcurrencyError);
        });

        test("appendEvent computes next version from latest stored event", async () => {
            findFirst.mockResolvedValue({version: 2});
            create.mockResolvedValue({});
            const repository = new DatabaseEventRepository(prismaStub);
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");
            const event = createTableActivatedEvent("table-1", "system", occurredAt);

            const saved = await repository.appendEvent(event);

            expect(saved.version).toBe(3);
            expect(findFirst).toHaveBeenCalledWith({
                where: {tableId: "table-1"},
                orderBy: {version: "desc"},
                select: {version: true}
            });
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({
                    tableId: "table-1",
                    version: 3,
                    eventType: "TABLE_ACTIVATED"
                })
            }));
        });

        test("appendEvent keeps provided version", async () => {
            findFirst.mockResolvedValue({version: 99});
            create.mockResolvedValue({});
            const repository = new DatabaseEventRepository(prismaStub);
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");
            const event = {
                ...createTableActivatedEvent("table-1", "system", occurredAt),
                version: 7
            };

            const saved = await repository.appendEvent(event);

            expect(saved.version).toBe(7);
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({version: 7})
            }));
        });

        test("getEvents maps rows to domain events and applies payload fallbacks", async () => {
            const createdAt = new Date("2030-01-01T09:00:00.000Z");
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");
            findMany.mockResolvedValue([
                {
                    tableId: "table-1",
                    eventType: "TABLE_ACTIVATED",
                    payload: null,
                    createdAt,
                    createdBy: "system",
                    occurredAt,
                    reason: "MANUAL_UPDATE",
                    version: 1
                },
                {
                    tableId: "table-1",
                    eventType: "TABLE_SETUP_STATUS_CHANGED",
                    payload: {newSetupStatus: "SET_UP"},
                    createdAt,
                    createdBy: "system",
                    occurredAt,
                    reason: "RESTORED",
                    version: 2
                }
            ]);

            const repository = new DatabaseEventRepository(prismaStub);
            const from = new Date("2030-01-01T00:00:00.000Z");
            const to = new Date("2030-01-02T00:00:00.000Z");

            const events = await repository.getEventsById("table-1", from, to);

            expect(findMany).toHaveBeenCalledWith({
                where: {tableId: "table-1", occurredAt: {gte: from, lte: to}},
                orderBy: {version: "asc"}
            });
            expect(events).toHaveLength(2);
            expect(events[0]).toMatchObject({
                tableId: "table-1",
                eventType: "TABLE_ACTIVATED",
                payload: {isActive: true},
                version: 1
            });
            expect(events[1]).toMatchObject({
                tableId: "table-1",
                eventType: "TABLE_SETUP_STATUS_CHANGED",
                payload: {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"},
                version: 2
            });
        });

        test("falls back to defaults for invalid stored payload values", async () => {
            const at = new Date("2030-01-01T10:00:00.000Z");
            const row = {tableId: "table-1", createdAt: at, createdBy: "system", occurredAt: at, reason: null};
            findMany.mockResolvedValue([
                {...row, eventType: "TABLE_SETUP_STATUS_CHANGED", version: 2, payload: {oldSetupStatus: "FOO", newSetupStatus: 42}},
                {...row, eventType: "TABLE_STATE_CHANGED", version: 3, payload: {oldState: "VIP", newState: {}}},
                {...row, eventType: "TABLE_NAME_CHANGED", version: 4, payload: {oldName: {}, newName: 7}}
            ]);
            const repository = new DatabaseEventRepository(prismaStub);

            const events = await repository.getEventsById("table-1");

            expect(events.map(event => event.payload)).toEqual([
                {oldSetupStatus: "UNKNOWN", newSetupStatus: "UNKNOWN"},
                {oldState: "STANDARD", newState: "STANDARD"},
                {oldName: "", newName: ""}
            ]);
        });

        test("maps deactivated event payload via factory", async () => {
            const createdAt = new Date("2030-01-01T09:00:00.000Z");
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");
            findMany.mockResolvedValue([
                {
                    tableId: "table-1",
                    eventType: "TABLE_DEACTIVATED",
                    payload: {isActive: false, note: "blocked"},
                    createdAt,
                    createdBy: "system",
                    occurredAt,
                    reason: "MANUAL_UPDATE",
                    version: 3
                }
            ]);
            const repository = new DatabaseEventRepository(prismaStub);

            const events = await repository.getEventsById("table-1");

            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                tableId: "table-1",
                eventType: "TABLE_DEACTIVATED",
                payload: {isActive: false},
                version: 3
            });
        });
    });
});

