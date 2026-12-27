import {someUserId} from "../auth/auth.test.fixture";
import {TableDto} from "./table";
import TableService from "./table.service";
import {InMemoryReservationRepository, ReservationRepository} from "../reservation/reservation.repository";
import {ReservationDTO} from "../reservation/reservation";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";

dayjs.extend(duration);
import {InMemoryEventStore} from "./history/event.repository";
import {TableViewService} from "./history/table.view.service";
import {storeTable} from "./table.test.fixture";
import {createTableNameChangedEvent} from "./history/event";
import {TableChangeBlockedError, TableConcurrencyError} from "../error/errorHandling";

describe("TableService", () => {
    let eventStore: InMemoryEventStore;
    let reservations: jest.Mocked<ReservationRepository>;
    let service: TableService;

    beforeEach(() => {
        eventStore = new InMemoryEventStore();
        reservations = {
            create: jest.fn(),
            reserveAtomically: jest.fn(),
            read: jest.fn().mockResolvedValue([]),
            delete: jest.fn(),
            findById: jest.fn(),
            changeStatus: jest.fn()
        };
        service = new TableService(eventStore, new TableViewService(eventStore), reservations);
    });

    describe("createTable", () => {
        test("records TABLE_CREATED with the complete initial state", async () => {
            const input = new TableDto({
                minCapacity: 2,
                maxCapacity: 4,
                name: "Fenster",
                communityTable: false,
                shape: "square",
                isActive: true,
                setupStatus: "UNKNOWN",
                width: 80,
                depth: 80,
                height: 75
            });

            const created = await service.createTable(input);

            expect(created).toMatchObject({id: input.id, name: "Fenster", minCapacity: 2, maxCapacity: 4});
            expect(await eventStore.getEventsById(input.id)).toEqual([expect.objectContaining({
                eventType: "TABLE_CREATED",
                tableId: input.id,
                version: 1,
                payload: {
                    name: "Fenster",
                    shape: "square",
                    minCapacity: 2,
                    maxCapacity: 4,
                    communityTable: false,
                    isActive: true,
                    setupStatus: "UNKNOWN",
                    width: 80,
                    depth: 80,
                    height: 75
                }
            })]);
            await expect(service.getAllTables()).resolves.toEqual([created]);
        });

        test.each([
            ["empty name", new TableDto({minCapacity: 1, maxCapacity: 4, name: ""}), "Table name is required"],
            ["whitespace name", new TableDto({minCapacity: 1, maxCapacity: 4, name: "   "}), "Table name is required"],
            ["too long name", new TableDto({minCapacity: 1, maxCapacity: 4, name: "x".repeat(256)}), "must not exceed 255 characters"],
            ["empty shape", new TableDto({minCapacity: 1, maxCapacity: 4, name: "Tisch", shape: " "}), "Table shape is required"],
            ["zero minimum", new TableDto({minCapacity: 0, maxCapacity: 4, name: "Tisch"}), "Table must have at least one seat"],
            ["negative minimum", new TableDto({minCapacity: -1, maxCapacity: 4, name: "Tisch"}), "Table must have at least one seat"],
            ["maximum below minimum", new TableDto({minCapacity: 4, maxCapacity: 2, name: "Tisch"}), "Table max capacity cannot be less than min capacity"],
            ["invalid dimension", new TableDto({width: 0}), "Table dimensions must be positive"],
            ["non-circular round table", new TableDto({shape: "round", width: 100, depth: 90}), "Round tables must have equal width and depth"]
        ])("rejects %s without writing", async (_description, table, message) => {
            await expect(service.createTable(table)).rejects.toThrow(message);
            await expect(eventStore.getEvents()).resolves.toEqual([]);
        });

        test("creates several tables atomically", async () => {
            await expect(service.createTables([
                new TableDto({minCapacity: 1, maxCapacity: 2, name: "Gültig"}),
                new TableDto({minCapacity: 1, maxCapacity: 2, name: ""})
            ])).rejects.toThrow("Table name is required");

            await expect(service.getAllTables()).resolves.toEqual([]);
        });

        test("rejects creating the same table twice", async () => {
            const table = new TableDto({minCapacity: 1, maxCapacity: 2, name: "Tisch"});
            await service.createTable(table);

            await expect(service.createTable(table)).rejects.toThrow(`Table ${table.id} already exists`);
        });

        test("propagates errors of the event store", async () => {
            const failure = new Error("Database unavailable");
            jest.spyOn(eventStore, "append").mockRejectedValue(failure);

            await expect(service.createTable(new TableDto({minCapacity: 1, maxCapacity: 2, name: "Tisch"}))).rejects.toBe(failure);
        });
    });

    describe("getAllTables", () => {
        test("propagates errors when loading tables", async () => {
            const failure = new Error("Database unavailable");
            jest.spyOn(eventStore, "getEvents").mockRejectedValue(failure);

            await expect(service.getAllTables()).rejects.toBe(failure);
        });
    });

    describe("updateTable", () => {
        test("rejects the change when the table was changed after it was read", async () => {
            const table = await storeTable(eventStore, {name: "Fenster", setupStatus: "SET_UP"});
            const append = eventStore.append.bind(eventStore);
            jest.spyOn(eventStore, "append").mockImplementationOnce(async (events, expectedVersion) => {
                await append([createTableNameChangedEvent(table.id, "other", new Date(), {oldName: "Fenster", newName: "Bar"}, "concurrent")]);
                return append(events, expectedVersion);
            });

            await expect(service.updateTable(table.id, {name: "Tisch 7", isActive: true, reason: "test"}))
                .rejects.toThrow(TableConcurrencyError);
            await expect(service.getTableById(table.id)).resolves.toMatchObject({name: "Bar"});
        });

        test("records name and setup status changes and the view reflects them", async () => {
            const table = await storeTable(eventStore, {name: "Fenster", setupStatus: "SET_UP"});

            const events = await service.updateTable(table.id, {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "BROKEN",
                reason: "test"
            });

            expect(events.map(event => event.eventType)).toEqual(["TABLE_NAME_CHANGED", "TABLE_SETUP_STATUS_CHANGED"]);
            expect(events.map(event => event.version)).toEqual([2, 3]);
            await expect(service.getTableById(table.id)).resolves.toMatchObject({
                id: table.id,
                name: "Tisch 7",
                isActive: true,
                setupStatus: "BROKEN"
            });
        });

        test("records a community table change as TABLE_STATE_CHANGED", async () => {
            const table = await storeTable(eventStore, {communityTable: false});

            const [event] = await service.updateTable(table.id, {
                name: table.name,
                isActive: true,
                communityTable: true,
                reason: "Umbau"
            });

            expect(event).toMatchObject({eventType: "TABLE_STATE_CHANGED", payload: {oldState: "STANDARD", newState: "COMMUNITY"}});
            await expect(service.getTableById(table.id)).resolves.toMatchObject({isCommunityTable: true});
        });

        test.each([
            ["standard to community", false, true],
            ["community to standard", true, false]
        ])("blocks switching from %s while future reservations exist", async (_, from, to) => {
            const table = await storeTable(eventStore, {communityTable: from});
            reservations.read.mockResolvedValue([{
                id: "r1", at: new Date(), userId: someUserId, quantity: 2, tables: [{tableId: table.id}]
            }]);

            await expect(service.updateTable(table.id, {name: table.name, isActive: true, communityTable: to, reason: "Umbau"}))
                .rejects.toThrow(TableChangeBlockedError);
            await expect(service.getTableById(table.id)).resolves.toMatchObject({isCommunityTable: from});
        });

        test("writes nothing when nothing changes", async () => {
            const table = await storeTable(eventStore);

            await expect(service.updateTable(table.id, {name: table.name, isActive: true, reason: "test"})).resolves.toEqual([]);
            expect(await eventStore.getEventsById(table.id)).toHaveLength(1);
        });

        test("rejects table update with unknown setup status", async () => {
            const table = await storeTable(eventStore, {setupStatus: "SET_UP"});

            await expect(service.updateTable(table.id, {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "INVALID_STATUS",
                reason: "test"
            })).rejects.toThrow("Unsupported table setup status: INVALID_STATUS");

            expect(await eventStore.getEventsById(table.id)).toHaveLength(1);
        });

        test.each([
            ["empty", ""],
            ["whitespace", "   "]
        ])("rejects table update with %s reason", async (_label, reason) => {
            const table = await storeTable(eventStore, {setupStatus: "SET_UP"});

            await expect(service.updateTable(table.id, {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "UNKNOWN",
                reason
            })).rejects.toThrow("Reason is required");

            expect(await eventStore.getEventsById(table.id)).toHaveLength(1);
        });

        test("rejects update of an unknown table", async () => {
            await expect(service.updateTable("unknown", {name: "Tisch", isActive: true, reason: "test"}))
                .rejects.toThrow("Table unknown not found");
        });

        test("previews affected reservations for deactivation", async () => {
            const table = await storeTable(eventStore, {name: "Window", minCapacity: 2, setupStatus: "SET_UP"});
            reservations.read.mockResolvedValue([
                {
                    id: "r1",
                    at: new Date("2030-01-15T12:00:00.000Z"),
                    userId: someUserId,
                    quantity: 2,
                    tables: [{tableId: table.id}]
                },
                {
                    id: "r2",
                    at: new Date("2030-01-15T13:00:00.000Z"),
                    userId: someUserId,
                    quantity: 2,
                    tables: [{tableId: "other"}]
                }
            ]);

            const result = await service.prepareDeactivation(table.id, new Date("2030-01-15T00:00:00.000Z"));

            expect(result.tableId).toBe(table.id);
            expect(result.affectedReservations).toHaveLength(1);
            expect(result.affectedReservations[0]).toMatchObject({reservationId: "r1", userId: expect.any(String), quantity: 2});
        });

        test("previews reservations that are still in progress, but not those that already ended", async () => {
            const repository = new InMemoryReservationRepository();
            const tableService = new TableService(eventStore, new TableViewService(eventStore), repository, dayjs.duration({minutes: 100}));
            const table = await storeTable(eventStore);
            await repository.create(new ReservationDTO(new Date(2030, 0, 15, 10, 0).toISOString(), someUserId, 2, [{tableId: table.id}]));
            await repository.create(new ReservationDTO(new Date(2030, 0, 15, 11, 0).toISOString(), someUserId, 2, [{tableId: table.id}]));

            const {affectedReservations} = await tableService.prepareDeactivation(table.id, new Date(2030, 0, 15, 12, 0));

            expect(Array.from(affectedReservations, reservation => reservation.userId)).toEqual([someUserId]);
        });

        test("rejects deactivation preview for unknown table", async () => {
            await expect(service.prepareDeactivation("unknown")).rejects.toThrow("Table unknown not found");
            expect(reservations.read).not.toHaveBeenCalled();
        });

        test("deactivation records TABLE_DEACTIVATED", async () => {
            const table = await storeTable(eventStore, {setupStatus: "SET_UP"});

            await service.updateTable(table.id, {
                name: table.name,
                isActive: false,
                setupStatus: "SET_UP",
                reason: "test"
            });

            expect(await eventStore.getEventsById(table.id)).toEqual([
                expect.objectContaining({eventType: "TABLE_CREATED"}),
                expect.objectContaining({
                    eventType: "TABLE_DEACTIVATED",
                    tableId: table.id,
                    createdBy: "system",
                    payload: {isActive: false},
                    reason: "test",
                    version: 2
                })
            ]);
        });

        test("a cancelled reservation no longer blocks the deactivation", async () => {
            const repository = new InMemoryReservationRepository();
            const tableService = new TableService(eventStore, new TableViewService(eventStore), repository);
            const table = await storeTable(eventStore);
            const tomorrow = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();
            const {id} = await repository.create(new ReservationDTO(tomorrow, someUserId, 2, [{tableId: table.id}]));
            await repository.changeStatus(id, "PENDING", "CANCELLED");

            await expect(tableService.updateTable(table.id, {name: table.name, isActive: false, reason: "Defekt"}))
                .resolves.toEqual([expect.objectContaining({eventType: "TABLE_DEACTIVATED"})]);
        });

        test("blocked deactivation writes none of the requested changes", async () => {
            const table = await storeTable(eventStore, {name: "Fenster"});
            reservations.read.mockResolvedValue([{
                id: "r1", at: new Date(), userId: someUserId, quantity: 2, tables: [{tableId: table.id}]
            }]);

            await expect(service.updateTable(table.id, {name: "Balkon", isActive: false, reason: "test"}))
                .rejects.toThrow("because it has 1 affected reservations");

            expect(await eventStore.getEventsById(table.id)).toHaveLength(1);
            await expect(service.getTableById(table.id)).resolves.toMatchObject({name: "Fenster", isActive: true});
        });

        test("activation with status change records both events with the reason", async () => {
            const table = await storeTable(eventStore, {isActive: false, setupStatus: "UNKNOWN"});

            const events = await service.updateTable(table.id, {
                name: table.name,
                isActive: true,
                setupStatus: "SET_UP",
                reason: "restored"
            });

            expect(events).toEqual([
                expect.objectContaining({
                    eventType: "TABLE_ACTIVATED",
                    tableId: table.id,
                    createdBy: "system",
                    payload: {isActive: true},
                    reason: "restored"
                }),
                expect.objectContaining({
                    eventType: "TABLE_SETUP_STATUS_CHANGED",
                    tableId: table.id,
                    createdBy: "system",
                    payload: {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"},
                    reason: "restored"
                })
            ]);
        });
    });
});
