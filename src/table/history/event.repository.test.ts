import {
    createTableActivatedEvent,
    createTableDeactivatedEvent
} from "./event";
import {DatabaseEventRepository, InMemoryEventStore} from "./event.repository";

describe("EventRepository", () => {
    describe("InMemoryEventStore", () => {
        test("assigns incremental versions per table", async () => {
            const store = new InMemoryEventStore();
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");

            const first = await store.appendEvent(
                createTableActivatedEvent("table-1", "system", occurredAt)
            );
            const second = await store.appendEvent(
                createTableDeactivatedEvent("table-1", "system", occurredAt, "MANUAL_UPDATE")
            );
            const otherTable = await store.appendEvent(
                createTableActivatedEvent("table-2", "system", occurredAt)
            );

            expect(first.version).toBe(1);
            expect(second.version).toBe(2);
            expect(otherTable.version).toBe(1);
        });

        test("filters events by inclusive from/to bounds", async () => {
            const store = new InMemoryEventStore();
            const at1 = new Date("2030-01-01T10:00:00.000Z");
            const at2 = new Date("2030-01-01T11:00:00.000Z");
            const at3 = new Date("2030-01-01T12:00:00.000Z");

            await store.appendEvent(createTableActivatedEvent("table-1", "system", at1));
            await store.appendEvent(createTableActivatedEvent("table-1", "system", at2));
            await store.appendEvent(createTableActivatedEvent("table-1", "system", at3));

            const result = await store.getEvents("table-1", at1, at2);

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

        const prismaStub = {
            tableHistory: {
                findFirst: (...args: unknown[]) => findFirst(...args),
                create: (...args: unknown[]) => create(...args),
                findMany: (...args: unknown[]) => findMany(...args)
            },
            $disconnect: jest.fn()
        } as any;

        beforeEach(() => {
            findFirst.mockReset();
            create.mockReset();
            findMany.mockReset();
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
                    reasonCode: "MANUAL_UPDATE",
                    version: 1
                },
                {
                    tableId: "table-1",
                    eventType: "TABLE_SETUP_STATUS_CHANGED",
                    payload: {newSetupStatus: "SET_UP"},
                    createdAt,
                    createdBy: "system",
                    occurredAt,
                    reasonCode: "RESTORED",
                    version: 2
                }
            ]);

            const repository = new DatabaseEventRepository(prismaStub);
            const from = new Date("2030-01-01T00:00:00.000Z");
            const to = new Date("2030-01-02T00:00:00.000Z");

            const events = await repository.getEvents("table-1", from, to);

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
                    reasonCode: "MANUAL_UPDATE",
                    version: 3
                }
            ]);
            const repository = new DatabaseEventRepository(prismaStub);

            const events = await repository.getEvents("table-1");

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

