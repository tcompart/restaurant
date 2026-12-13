import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {TableDto, TableEntity} from "./table";
import {TableRepository} from "./table.repository";
import TableService from "./table.service";
import {ReservationRepository} from "../reservation/reservation.repository";
import {Configuration} from "../configuration/configuration";
import {TimeOfDay} from "../time/timeOfDay";

dayjs.extend(duration);

describe("TableService", () => {
    let repository: jest.Mocked<TableRepository>;
    let reservations: jest.Mocked<ReservationRepository>;
    let service: TableService;

    beforeEach(() => {
        repository = {
            upsert: jest.fn(),
            getAll: jest.fn(),
            getById: jest.fn(),
            deleteAll: jest.fn(),
            createMany: jest.fn(),
            getActiveAndAvailableTables: jest.fn()
        };
        reservations = {
            create: jest.fn(),
            reserveAtomically: jest.fn(),
            read: jest.fn(),
            delete: jest.fn()
        };
        const configuration: Configuration = {
            tables: [],
            opens: new TimeOfDay(8),
            lastSeating: new TimeOfDay(20, 30),
            seatingDuration: dayjs.duration({minutes: 100})
        };
        service = new TableService(repository, configuration, reservations);
    });


    describe("saveTable", () => {
        test("saves a valid table and returns the repository result", async () => {
            const input = new TableDto({
                minCapacity: 2,
                maxCapacity: 4,
                name: "Fenster",
                communityTable: false,
                shape: "square",
                isActive: true,
                setupStatus: "UNKNOWN"
            });
            const saved = new TableEntity(2, 4, "Fenster", false, "square", true, "UNKNOWN");
            repository.upsert.mockResolvedValue(saved);

            await expect(service.saveTable(input)).resolves.toBe(saved);
            expect(repository.upsert).toHaveBeenCalledTimes(1);
            expect(repository.upsert).toHaveBeenCalledWith(input);
        });

        test.each([
            ["empty name", new TableDto({minCapacity: 1, maxCapacity: 4, name: ""}), "Table name is required"],
            ["whitespace name", new TableDto({minCapacity: 1, maxCapacity: 4, name: "   "}), "Table name is required"],
            ["zero minimum", new TableDto({
                minCapacity: 0,
                maxCapacity: 4,
                name: "Tisch"
            }), "Table must have at least one seat"],
            ["negative minimum", new TableDto({
                minCapacity: -1,
                maxCapacity: 4,
                name: "Tisch"
            }), "Table must have at least one seat"],
            ["maximum below minimum", new TableDto({
                minCapacity: 4,
                maxCapacity: 2,
                name: "Tisch"
            }), "Table max capacity cannot be less than min capacity"]
        ])("rejects %s without writing", async (_description, table, message) => {
            await expect(service.saveTable(table)).rejects.toThrow(message);
            expect(repository.upsert).not.toHaveBeenCalled();
        });

        test("returns the tables supplied by the repository", async () => {
            const tables = [new TableEntity(1, 2, "Tisch", false, "round", true, "SET_UP")];
            repository.getAll.mockResolvedValue(tables);

            await expect(service.getAllTables()).resolves.toBe(tables);
            expect(repository.getAll).toHaveBeenCalledTimes(1);
        });

        test("propagates errors when saving", async () => {
            const failure = new Error("Database unavailable");
            repository.upsert.mockRejectedValue(failure);

            await expect(service.saveTable(new TableDto({
                minCapacity: 1,
                maxCapacity: 2,
                name: "Tisch"
            }))).rejects.toBe(failure);
        });
    });
    describe("updateTable", () => {

        test("propagates errors when loading tables", async () => {
            const failure = new Error("Database unavailable");
            repository.getAll.mockRejectedValue(failure);

            await expect(service.getAllTables()).rejects.toBe(failure);
        });

        test("updates table with known setup status", async () => {
            const table = new TableEntity(1, 4, "Fenster", false, "square", true, "SET_UP");
            table.id = "table-1";
            repository.getById.mockResolvedValue(table);
            repository.upsert.mockResolvedValue(table);

            await service.updateTable("table-1", {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "BROKEN",
                reason: "test"
            });

            expect(repository.upsert).toHaveBeenCalledTimes(1);
            expect(repository.upsert).toHaveBeenCalledWith(expect.objectContaining({
                id: "table-1",
                name: "Tisch 7",
                isActive: true,
                setupStatus: "BROKEN"
            }));
        });

        test("rejects table update with unknown setup status", async () => {
            const table = new TableEntity(1, 4, "Fenster", false, "square", true, "SET_UP");
            table.id = "table-1";
            repository.getById.mockResolvedValue(table);

            await expect(service.updateTable("table-1", {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "INVALID_STATUS",
                reason: "test"
            })).rejects.toThrow("Unsupported table setup status: INVALID_STATUS");

            expect(repository.upsert).not.toHaveBeenCalled();
        });

        test.each([
            ["empty", ""],
            ["whitespace", "   "]
        ])("rejects table update with %s reason", async (_label, reason) => {
            const table = new TableEntity(1, 4, "Fenster", false, "square", true, "SET_UP");
            table.id = "table-1";
            repository.getById.mockResolvedValue(table);

            await expect(service.updateTable("table-1", {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "UNKNOWN",
                reason
            })).rejects.toThrow("Reason is required");

            expect(repository.upsert).not.toHaveBeenCalled();
        });

        test("previews affected reservations for deactivation", async () => {
            const tableId = "table-1";
            repository.getById.mockImplementation(async (id: string) => {
                if (id !== tableId) return null;
                const table = new TableEntity(2, 4, "Window", false, "square", true, "SET_UP");
                table.id = tableId;
                return table;
            });
            reservations.read.mockResolvedValue([
                {
                    id: "r1",
                    at: new Date("2030-01-15T12:00:00.000Z"),
                    email: "a@example.com",
                    name: "A",
                    quantity: 2,
                    tables: [{tableId}]
                },
                {
                    id: "r2",
                    at: new Date("2030-01-15T13:00:00.000Z"),
                    email: "b@example.com",
                    name: "B",
                    quantity: 2,
                    tables: [{tableId: "other"}]
                }
            ]);

            const result = await service.prepareDeactivation(tableId, new Date("2030-01-15T00:00:00.000Z"));

            expect(result.tableId).toBe(tableId);
            expect(result.affectedReservations).toHaveLength(1);
            expect(result.affectedReservations[0]).toMatchObject({reservationId: "r1", name: "A", quantity: 2});
        });

        test("rejects deactivation preview for unknown table", async () => {
            repository.getById.mockResolvedValue(null);

            await expect(service.prepareDeactivation("unknown")).rejects.toThrow("Table unknown not found");
            expect(reservations.read).not.toHaveBeenCalled();
        });

        test("update a table deactivation triggers event store", async () => {
            const table = new TableEntity(1, 4, "Fenster", false, "square", true, "SET_UP");
            table.id = "table-1";
            repository.getById.mockResolvedValue(table);
            repository.upsert.mockResolvedValue(table);
            reservations.read.mockResolvedValue([]);
            const writeEventStore = {
                appendEvent: jest.fn()
            };
            service = new TableService(repository, {
                tables: [],
                opens: new TimeOfDay(8),
                lastSeating: new TimeOfDay(20, 30),
                seatingDuration: dayjs.duration({minutes: 100})
            }, reservations, writeEventStore);

            await service.updateTable("table-1", {
                name: "Tisch 7",
                isActive: false,
                setupStatus: "SET_UP",
                reason: "test"
            });

            expect(writeEventStore.appendEvent).toHaveBeenCalledTimes(1);
            expect(writeEventStore.appendEvent).toHaveBeenCalledWith(expect.objectContaining({
                eventType: "TABLE_DEACTIVATED",
                tableId: "table-1",
                createdBy: "system",
                payload: {isActive: false},
                reasonCode: "MANUAL_UPDATE"
            }));
        });

        test("update a table activation with status change triggers twice event store", async () => {
            const table = new TableEntity(1, 4, "Fenster", false, "square", false, "UNKNOWN");
            table.id = "table-1";
            repository.getById.mockResolvedValue(table);
            repository.upsert.mockResolvedValue(table);
            reservations.read.mockResolvedValue([]);
            const writeEventStore = {
                appendEvent: jest.fn()
            };
            service = new TableService(repository, {
                tables: [],
                opens: new TimeOfDay(8),
                lastSeating: new TimeOfDay(20, 30),
                seatingDuration: dayjs.duration({minutes: 100})
            }, reservations, writeEventStore);

            await service.updateTable("table-1", {
                name: "Tisch 7",
                isActive: true,
                setupStatus: "SET_UP",
                reason: "restored"
            });

            expect(writeEventStore.appendEvent).toHaveBeenCalledTimes(2);
            const appendedEvents = writeEventStore.appendEvent.mock.calls.map(([event]) => event);
            expect(appendedEvents).toHaveLength(2);
            expect(appendedEvents).toEqual(expect.arrayContaining([
                expect.objectContaining({
                    eventType: "TABLE_ACTIVATED",
                    tableId: "table-1",
                    createdBy: "system",
                    payload: {isActive: true},
                    reasonCode: "MANUAL_UPDATE"
                }),
                expect.objectContaining({
                    eventType: "TABLE_SETUP_STATUS_CHANGED",
                    tableId: "table-1",
                    createdBy: "system",
                    payload: {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"},
                    reasonCode: "RESTORED"
                })
            ]));
        })
    });
});