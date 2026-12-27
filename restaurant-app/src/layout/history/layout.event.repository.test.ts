import {
    createLayoutActivatedEvent,
    createLayoutCreatedEvent,
    createLayoutDeactivatedEvent,
    createLayoutRenamedEvent,
    createTablePlacedEvent,
    createTableUnplacedEvent
} from "./layout.event";
import {
    DatabaseLayoutEventRepository,
    InMemoryLayoutEventStore,
    toDateOrUndefined,
    toDomainLayoutEvent
} from "./layout.event.repository";
import {LayoutConcurrencyError, LayoutNotFoundError} from "../../error/errorHandling";
import {Prisma} from "@prisma/client";

const activeFrom = new Date("2030-01-04T00:00:00.000Z");
const activeUntil = new Date("2030-01-06T00:00:00.000Z");

const created = (layoutId: string, occurredAt = new Date("2030-01-01T09:00:00.000Z")) => createLayoutCreatedEvent(
    layoutId, "staff-1", occurredAt, {layoutId, name: "Wochenende", isActive: true, activeFrom, activeUntil}
);

describe("LayoutEventRepository", () => {
    describe("InMemoryLayoutEventStore", () => {
        test("assigns incremental versions per layout", async () => {
            const store = new InMemoryLayoutEventStore();
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");

            const [first] = await store.append([created("layout-1")]);
            const [second] = await store.append([
                createLayoutDeactivatedEvent("layout-1", "staff-1", occurredAt, "Pause")
            ]);
            const [otherLayout] = await store.append([created("layout-2")]);

            expect(first.version).toBe(1);
            expect(second.version).toBe(2);
            expect(otherLayout.version).toBe(1);
        });

        test("returns an empty result for an empty batch", async () => {
            const store = new InMemoryLayoutEventStore();

            await expect(store.append([])).resolves.toEqual([]);
        });

        test("rejects events for a layout that was never created", async () => {
            const store = new InMemoryLayoutEventStore();

            await expect(store.append([createLayoutActivatedEvent("layout-1", "staff-1", new Date())]))
                .rejects.toThrow(LayoutNotFoundError);
        });

        test("rejects creating a layout twice", async () => {
            const store = new InMemoryLayoutEventStore();
            await store.append([created("layout-1")]);

            await expect(store.append([created("layout-1")])).rejects.toThrow("Layout layout-1 already exists");
        });

        test("appends a batch atomically and versions events within the batch", async () => {
            const store = new InMemoryLayoutEventStore();
            await store.append([created("layout-1")]);

            const saved = await store.append([
                createLayoutRenamedEvent("layout-1", "staff-2", new Date(), {oldName: "Wochenende", newName: "Silvester"}),
                createLayoutDeactivatedEvent("layout-1", "staff-2", new Date(), "Pause")
            ], 1);

            expect(saved.map(event => event.version)).toEqual([2, 3]);

            await expect(store.append([
                created("layout-2"),
                createLayoutActivatedEvent("unknown", "staff-1", new Date())
            ])).rejects.toThrow(LayoutNotFoundError);

            await expect(store.getEventsById("layout-2")).resolves.toEqual([]);
        });

        test("rejects a batch when the stream moved past the expected version", async () => {
            const store = new InMemoryLayoutEventStore();
            await store.append([created("layout-1")]);
            await store.append([createLayoutDeactivatedEvent("layout-1", "staff-1", new Date(), "concurrent")]);

            await expect(store.append([createLayoutActivatedEvent("layout-1", "staff-1", new Date())], 1))
                .rejects.toThrow(LayoutConcurrencyError);
            await expect(store.getEventsById("layout-1")).resolves.toHaveLength(2);
        });

        test("filters events by layout and returns all events in append order", async () => {
            const store = new InMemoryLayoutEventStore();
            await store.append([created("layout-1")]);
            await store.append([created("layout-2")]);
            await store.append([createLayoutDeactivatedEvent("layout-1", "staff-1", new Date(), "Pause")]);

            expect((await store.getEventsById("layout-1")).map(event => event.eventType))
                .toEqual(["LAYOUT_CREATED", "LAYOUT_DEACTIVATED"]);
            expect((await store.getEvents()).map(event => event.layoutId))
                .toEqual(["layout-1", "layout-2", "layout-1"]);
        });

        test("serializes work passed to withLockedLayouts", async () => {
            const store = new InMemoryLayoutEventStore();
            await store.append([created("layout-1")]);
            const order: string[] = [];

            const rename = (name: string, delay: number) => store.withLockedLayouts(["layout-1"], async txStore => {
                const events = await txStore.getEventsById("layout-1");
                await new Promise(resolve => setTimeout(resolve, delay));
                await txStore.append([
                    createLayoutRenamedEvent("layout-1", "staff-1", new Date(), {oldName: "x", newName: name})
                ], events.length);
                order.push(name);
            });

            await Promise.all([rename("A", 20), rename("B", 0)]);

            expect(order).toEqual(["A", "B"]);
            expect((await store.getEventsById("layout-1")).map(event => event.version)).toEqual([1, 2, 3]);
        });

        test("releases the lock when locked work fails", async () => {
            const store = new InMemoryLayoutEventStore();

            await expect(store.withLockedLayouts(["layout-1"], async () => {
                throw new Error("boom");
            })).rejects.toThrow("boom");

            await expect(store.withLockedLayouts(["layout-1"], async () => "ok")).resolves.toBe("ok");
        });
    });

    describe("DatabaseLayoutEventRepository", () => {
        const findFirst = jest.fn();
        const create = jest.fn();
        const findMany = jest.fn();
        const upsertLayout = jest.fn();
        const queryRaw = jest.fn();

        const prismaStub: any = {
            layoutHistory: {
                findFirst: (...args: unknown[]) => findFirst(...args),
                create: (...args: unknown[]) => create(...args),
                findMany: (...args: unknown[]) => findMany(...args)
            },
            layout: {
                upsert: (...args: unknown[]) => upsertLayout(...args)
            },
            $queryRaw: (...args: unknown[]) => queryRaw(...args),
            $transaction: (work: (tx: unknown) => Promise<unknown>) => work(prismaStub),
            $disconnect: jest.fn()
        };

        beforeEach(() => {
            findFirst.mockReset();
            create.mockReset();
            findMany.mockReset();
            upsertLayout.mockReset();
            queryRaw.mockReset();
        });

        test("LAYOUT_CREATED creates the identity anchor inside the transaction", async () => {
            findFirst.mockResolvedValue(null);
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            const [saved] = await repository.append([created("layout-1")]);

            expect(saved.version).toBe(1);
            expect(upsertLayout).toHaveBeenCalledWith({where: {id: "layout-1"}, create: {id: "layout-1"}, update: {}});
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({layoutId: "layout-1", version: 1, eventType: "LAYOUT_CREATED"})
            }));
        });

        test("returns an empty result for an empty batch", async () => {
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.append([])).resolves.toEqual([]);
            expect(create).not.toHaveBeenCalled();
        });

        test("rejects events for a layout without stream", async () => {
            findFirst.mockResolvedValue(null);
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.append([createLayoutActivatedEvent("layout-1", "staff-1", new Date())]))
                .rejects.toThrow(LayoutNotFoundError);
            expect(create).not.toHaveBeenCalled();
        });

        test("rejects creating a layout twice", async () => {
            findFirst.mockResolvedValue({version: 1});
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.append([created("layout-1")])).rejects.toThrow("Layout layout-1 already exists");
            expect(create).not.toHaveBeenCalled();
        });

        test("rejects a batch when the stream moved past the expected version", async () => {
            findFirst.mockResolvedValue({version: 2});
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.append([createLayoutActivatedEvent("layout-1", "staff-1", new Date())], 1))
                .rejects.toThrow(LayoutConcurrencyError);
            expect(create).not.toHaveBeenCalled();
        });

        test("reports a concurrent writer on the same version as conflict", async () => {
            findFirst.mockResolvedValue({version: 1});
            create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError(
                "Unique constraint failed on the fields: (`layoutId`,`version`)",
                {code: "P2002", clientVersion: "test"}
            ));
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.append([createLayoutActivatedEvent("layout-1", "staff-1", new Date())], 1))
                .rejects.toThrow(LayoutConcurrencyError);
        });

        test("rethrows unexpected database errors", async () => {
            findFirst.mockResolvedValue({version: 1});
            create.mockRejectedValue(new Error("connection lost"));
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.append([createLayoutActivatedEvent("layout-1", "staff-1", new Date())]))
                .rejects.toThrow("connection lost");
        });

        test("append computes next version from latest stored event", async () => {
            findFirst.mockResolvedValue({version: 2});
            create.mockResolvedValue({});
            const repository = new DatabaseLayoutEventRepository(prismaStub);
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");
            const event = createLayoutActivatedEvent("layout-1", "staff-1", occurredAt);

            const [saved] = await repository.append([event]);

            expect(saved.version).toBe(3);
            expect(findFirst).toHaveBeenCalledWith({
                where: {layoutId: "layout-1"},
                orderBy: {version: "desc"},
                select: {version: true}
            });
            expect(upsertLayout).not.toHaveBeenCalled();
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({
                    layoutId: "layout-1",
                    version: 3,
                    eventType: "LAYOUT_ACTIVATED"
                })
            }));
        });

        test("append keeps provided version", async () => {
            findFirst.mockResolvedValue({version: 99});
            create.mockResolvedValue({});
            const repository = new DatabaseLayoutEventRepository(prismaStub);
            const event = {
                ...createLayoutActivatedEvent("layout-1", "staff-1", new Date("2030-01-01T10:00:00.000Z")),
                version: 7
            };

            const [saved] = await repository.append([event]);

            expect(saved.version).toBe(7);
            expect(create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({version: 7})
            }));
        });

        test("getEventsById and getEvents map rows to domain events", async () => {
            const createdAt = new Date("2030-01-01T09:00:00.000Z");
            const occurredAt = new Date("2030-01-01T10:00:00.000Z");
            findMany.mockResolvedValue([
                {
                    layoutId: "layout-1",
                    eventType: "LAYOUT_CREATED",
                    payload: {
                        layoutId: "layout-1",
                        name: "Wochenende",
                        isActive: true,
                        activeFrom: activeFrom.toISOString(),
                        activeUntil: activeUntil.toISOString()
                    },
                    createdAt,
                    createdBy: "staff-1",
                    occurredAt,
                    reason: null,
                    version: 1
                }
            ]);
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            const byId = await repository.getEventsById("layout-1");
            const all = await repository.getEvents();

            expect(findMany).toHaveBeenNthCalledWith(1, {where: {layoutId: "layout-1"}, orderBy: {version: "asc"}});
            expect(findMany).toHaveBeenNthCalledWith(2, {orderBy: [{version: "asc"}, {createdAt: "asc"}]});
            expect(byId).toEqual(all);
            expect(byId[0]).toEqual({
                layoutId: "layout-1",
                eventType: "LAYOUT_CREATED",
                payload: {layoutId: "layout-1", name: "Wochenende", isActive: true, activeFrom, activeUntil},
                createdAt,
                createdBy: "staff-1",
                occurredAt,
                reason: undefined,
                version: 1
            });
        });

        test("withLockedLayouts locks layouts in ascending id order before running work", async () => {
            findMany.mockResolvedValue([]);
            queryRaw.mockResolvedValue([]);
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            const result = await repository.withLockedLayouts(["layout-b", "layout-a", "layout-b"], async store => {
                await store.getEvents();
                return "done";
            });

            expect(result).toBe("done");
            expect(queryRaw).toHaveBeenCalledTimes(1);
            const sql = queryRaw.mock.calls[0][0] as Prisma.Sql;
            expect(sql.sql).toContain("FOR UPDATE");
            expect(sql.values).toEqual(["layout-a", "layout-b"]);
        });

        test("withLockedLayouts skips locking when no layout ids are given", async () => {
            const repository = new DatabaseLayoutEventRepository(prismaStub);

            await expect(repository.withLockedLayouts([], async () => 42)).resolves.toBe(42);
            expect(queryRaw).not.toHaveBeenCalled();
        });
    });

    describe("toDomainLayoutEvent", () => {
        const createdAt = new Date("2030-01-01T09:00:00.000Z");
        const occurredAt = new Date("2030-01-01T10:00:00.000Z");
        const row = {
            layoutId: "layout-1",
            createdAt,
            createdBy: "staff-1",
            occurredAt,
            reason: "Test",
            version: 1
        };

        test("deserializes ISO date strings of LAYOUT_CREATED into Date objects", () => {
            const event = toDomainLayoutEvent({
                ...row,
                eventType: "LAYOUT_CREATED",
                payload: {
                    layoutId: "layout-1",
                    name: "Silvester",
                    isActive: false,
                    activeFrom: "2030-12-31T18:00:00.000Z",
                    activeUntil: "2031-01-01T06:00:00.000Z"
                }
            });

            expect(event.eventType).toBe("LAYOUT_CREATED");
            if (event.eventType !== "LAYOUT_CREATED") {
                throw new Error("unexpected event type");
            }
            expect(event.payload.activeFrom).toBeInstanceOf(Date);
            expect(event.payload.activeFrom.toISOString()).toBe("2030-12-31T18:00:00.000Z");
            expect(event.payload.activeUntil).toBeInstanceOf(Date);
            expect(event.payload.activeUntil?.toISOString()).toBe("2031-01-01T06:00:00.000Z");
            expect(event.payload).toMatchObject({layoutId: "layout-1", name: "Silvester", isActive: false});
            expect(event.reason).toBe("Test");
        });

        test("keeps Date instances and omits missing activeUntil", () => {
            const event = toDomainLayoutEvent({
                ...row,
                eventType: "LAYOUT_CREATED",
                payload: {layoutId: "layout-1", name: "Standard", isActive: true, activeFrom} as any
            });

            if (event.eventType !== "LAYOUT_CREATED") {
                throw new Error("unexpected event type");
            }
            expect(event.payload.activeFrom).toEqual(activeFrom);
            expect(event.payload.activeFrom).not.toBe(activeFrom);
            expect("activeUntil" in event.payload).toBe(false);
        });

        test.each([
            ["missing name", {isActive: true, activeFrom: "2030-01-04T00:00:00.000Z"}, "name must be a non-blank string"],
            ["blank name", {name: "   ", isActive: true, activeFrom: "2030-01-04T00:00:00.000Z"}, "name must be a non-blank string"],
            ["non-string name", {name: 7, isActive: true, activeFrom: "2030-01-04T00:00:00.000Z"}, "name must be a non-blank string"],
            ["missing isActive", {name: "Standard", activeFrom: "2030-01-04T00:00:00.000Z"}, "isActive must be a boolean"],
            ["non-boolean isActive", {name: "Standard", isActive: "yes", activeFrom: "2030-01-04T00:00:00.000Z"}, "isActive must be a boolean"],
            ["missing activeFrom", {name: "Standard", isActive: true}, "activeFrom must be a valid date"],
            ["invalid activeFrom", {name: "Standard", isActive: true, activeFrom: "not-a-date"}, "activeFrom must be a valid date"],
            ["invalid activeUntil", {name: "Standard", isActive: true, activeFrom: "2030-01-04T00:00:00.000Z", activeUntil: "also-invalid"}, "activeUntil must be a valid date"],
            ["blank payload layoutId", {layoutId: "", name: "Standard", isActive: true, activeFrom: "2030-01-04T00:00:00.000Z"}, "layoutId must be a non-blank string"]
        ])("rejects LAYOUT_CREATED with %s instead of applying defaults", (_label, payload, detail) => {
            expect(() => toDomainLayoutEvent({...row, eventType: "LAYOUT_CREATED", payload: payload as any}))
                .toThrow("Invalid LAYOUT_CREATED event for layout layout-1: " + detail);
        });

        test("rejects a LAYOUT_CREATED row without payload", () => {
            expect(() => toDomainLayoutEvent({...row, eventType: "LAYOUT_CREATED", payload: null}))
                .toThrow("Invalid LAYOUT_CREATED event for layout layout-1: name must be a non-blank string");
        });

        test("uses the row layoutId when the LAYOUT_CREATED payload has none", () => {
            const event = toDomainLayoutEvent({
                ...row,
                eventType: "LAYOUT_CREATED",
                payload: {name: "Standard", isActive: true, activeFrom: "2030-01-04T00:00:00.000Z", activeUntil: null}
            });

            expect(event.payload).toEqual({layoutId: "layout-1", name: "Standard", isActive: true, activeFrom});
        });

        test("maps renamed, activated and deactivated events", () => {
            const renamed = toDomainLayoutEvent({
                ...row,
                eventType: "LAYOUT_RENAMED",
                payload: {oldName: "Wochenende", newName: "Silvester"}
            });
            const activated = toDomainLayoutEvent({...row, eventType: "LAYOUT_ACTIVATED", payload: null});
            const deactivated = toDomainLayoutEvent({
                ...row,
                eventType: "LAYOUT_DEACTIVATED",
                payload: {isActive: false, note: "ignored"}
            });

            expect(renamed).toMatchObject({eventType: "LAYOUT_RENAMED", payload: {oldName: "Wochenende", newName: "Silvester"}});
            expect(activated).toMatchObject({eventType: "LAYOUT_ACTIVATED", payload: {isActive: true}});
            expect(deactivated).toMatchObject({eventType: "LAYOUT_DEACTIVATED", payload: {isActive: false}});
        });

        test.each([
            [{newName: "Silvester"}, "oldName"],
            [{oldName: "Wochenende"}, "newName"],
            [{oldName: "Wochenende", newName: " "}, "newName"],
            [{oldName: 5, newName: "Silvester"}, "oldName"],
            [null, "oldName"]
        ])("rejects LAYOUT_RENAMED with invalid names %p", (payload, field) => {
            expect(() => toDomainLayoutEvent({...row, eventType: "LAYOUT_RENAMED", payload: payload as any}))
                .toThrow("Invalid LAYOUT_RENAMED event for layout layout-1: " + field + " must be a non-blank string");
        });

        test("rejects unknown layout event types", () => {
            expect(() => toDomainLayoutEvent({...row, eventType: "LAYOUT_RESIZED" as any, payload: {}}))
                .toThrow("Unknown layout event type: LAYOUT_RESIZED");
        });
    });

    describe("toDateOrUndefined", () => {
        test.each([
            ["2030-01-04T00:00:00.000Z", "2030-01-04T00:00:00.000Z"],
            [new Date("2030-01-04T00:00:00.000Z"), "2030-01-04T00:00:00.000Z"],
            [Date.UTC(2030, 0, 4), "2030-01-04T00:00:00.000Z"]
        ])("converts %p into a Date", (value, iso) => {
            const date = toDateOrUndefined(value);
            expect(date).toBeInstanceOf(Date);
            expect(date?.toISOString()).toBe(iso);
        });

        test.each([undefined, null, "", "not-a-date", new Date("invalid"), {}, true])(
            "returns undefined for %p",
            value => {
                expect(toDateOrUndefined(value)).toBeUndefined();
            }
        );
    });
});

describe("toDomainLayoutEvent table placements", () => {
    const row = {
        layoutId: "layout-1",
        createdAt: new Date("2030-01-01T09:00:00.000Z"),
        createdBy: "staff-1",
        occurredAt: new Date("2030-01-01T10:00:00.000Z"),
        reason: "Umstellen",
        version: 2
    };

    test("maps TABLE_PLACED rows", () => {
        const event = toDomainLayoutEvent({
            ...row,
            eventType: "TABLE_PLACED",
            payload: {tableId: "table-1", zoneId: "zone-1", x: 120, y: 200, rotation: 270}
        });

        expect(event).toEqual({
            ...row,
            eventType: "TABLE_PLACED",
            payload: {tableId: "table-1", zoneId: "zone-1", x: 120, y: 200, rotation: 270}
        });
    });

    const placed = {tableId: "table-1", zoneId: "zone-1", x: 120, y: 200, rotation: 270};

    test.each([
        ["missing tableId", {...placed, tableId: undefined}, "tableId must be a non-blank string"],
        ["non-string tableId", {...placed, tableId: 5}, "tableId must be a non-blank string"],
        ["missing zoneId", {...placed, zoneId: undefined}, "zoneId must be a non-blank string"],
        ["blank zoneId", {...placed, zoneId: ""}, "zoneId must be a non-blank string"],
        ["missing x", {...placed, x: undefined}, "x must be a finite number"],
        ["non-numeric x", {...placed, x: "10"}, "x must be a finite number"],
        ["non-finite y", {...placed, y: Number.POSITIVE_INFINITY}, "y must be a finite number"],
        ["missing y", {...placed, y: null}, "y must be a finite number"],
        ["invalid rotation", {...placed, rotation: 45}, "rotation must be one of 0, 90, 180 or 270"],
        ["missing rotation", {...placed, rotation: undefined}, "rotation must be one of 0, 90, 180 or 270"]
    ])("rejects TABLE_PLACED with %s instead of applying defaults", (_label, payload, detail) => {
        expect(() => toDomainLayoutEvent({...row, eventType: "TABLE_PLACED", payload: payload as any}))
            .toThrow("Invalid TABLE_PLACED event for layout layout-1: " + detail);
    });

    test("maps TABLE_UNPLACED rows", () => {
        const event = toDomainLayoutEvent({...row, eventType: "TABLE_UNPLACED", payload: {tableId: "table-1"}});

        expect(event).toEqual({...row, eventType: "TABLE_UNPLACED", payload: {tableId: "table-1"}});
    });

    test.each([{}, {tableId: ""}, {tableId: 5}, null])(
        "rejects TABLE_UNPLACED without a valid tableId %p",
        payload => {
            expect(() => toDomainLayoutEvent({...row, eventType: "TABLE_UNPLACED", payload: payload as any}))
                .toThrow("Invalid TABLE_UNPLACED event for layout layout-1: tableId must be a non-blank string");
        }
    );

    test("persists and reads placement events through the in-memory store", async () => {
        const store = new InMemoryLayoutEventStore();
        await store.append([created("layout-1")]);
        await store.append([
            createTablePlacedEvent("layout-1", "staff-1", new Date(), {
                tableId: "table-1", zoneId: "zone-1", x: 10, y: 20, rotation: 90
            }, "Stellen"),
            createTableUnplacedEvent("layout-1", "staff-1", new Date(), {tableId: "table-2"}, "Raus")
        ], 1);

        const events = await store.getEventsById("layout-1");
        expect(events.map(event => [event.eventType, event.version])).toEqual([
            ["LAYOUT_CREATED", 1],
            ["TABLE_PLACED", 2],
            ["TABLE_UNPLACED", 3]
        ]);
    });
});
