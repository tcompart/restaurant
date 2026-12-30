import {someUserId} from "../auth/auth.test.fixture";
import {TableController} from "./table.ctrl";
import {TableSetupStatus} from "./table";
import {InMemoryReservationRepository} from "../reservation/reservation.repository";
import {ReservationDTO} from "../reservation/reservation";
import {InMemoryEventStore} from "../eventstore/event.store";
import {TableViewService} from "./history/table.view.service";
import {storeTable} from "./table.test.fixture";

const createFixture = () => {
    const eventStore = new InMemoryEventStore();
    const tableView = new TableViewService(eventStore);
    const reservationRepository = new InMemoryReservationRepository()
    const controller = new TableController(eventStore, reservationRepository);
    return {eventStore, tableView, reservationRepository, controller};
};

const createStoredTable = (
    eventStore: InMemoryEventStore,
    overrides: Partial<{
        minCapacity: number;
        maxCapacity: number;
        name: string;
        isActive: boolean;
        setupStatus: TableSetupStatus;
    }> = {}
) => storeTable(eventStore, overrides);

const createReservationForTable = (
    reservationRepository: InMemoryReservationRepository,
    tableId: string,
    at: Date = new Date()
) => reservationRepository.create(new ReservationDTO(at.toISOString(), someUserId, 2, [{tableId}]));

describe("TableController", () => {
    describe("initialization", () => {
        test("can be constructed with the default configuration", async () => {
            const controller = new TableController();

            await expect(controller.getAllTables()).resolves.toEqual([]);
        });
    })

    describe("getAllTables", () => {
        test("returns the tables projected from the event store", async () => {
            const {eventStore, controller} = createFixture();
            const stored = await createStoredTable(eventStore);

            const result = await controller.getAllTables();

            expect(result).toEqual([stored]);
        });

        test("propagates event store read errors", async () => {
            const eventStore = new InMemoryEventStore();
            const failure = new Error("Database unavailable");
            jest.spyOn(eventStore, "readStreams").mockRejectedValue(failure);

            await expect(new TableController(eventStore).getAllTables()).rejects.toBe(failure);
        });
    });

    describe('change tables', () => {

        test("rejects changes of an unknown table", async () => {
            await expect(new TableController().changeTableStatus({tableId: "1", name: "Fenster", isActive: true, reason: "test"}))
                .rejects.toThrow("Table 1 not found");
        });

        test("propagates event store write errors", async () => {
            const {eventStore, controller} = createFixture();
            const stored = await createStoredTable(eventStore);
            const failure = new Error("Database unavailable");
            jest.spyOn(eventStore, "append").mockRejectedValue(failure);

            await expect(controller.changeTableStatus({tableId: stored.id, name: "Balkon", isActive: true, reason: "test"})).rejects.toBe(failure);
        });

        test("returns the unchanged table when nothing changes", async () => {
            const {eventStore, controller} = createFixture();
            const stored = await createStoredTable(eventStore);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Fenster", isActive: true, reason: "test"});

            expect(result).toEqual(stored);
        });

        test("changes the table name and active status", async () => {
            const {eventStore, controller} = createFixture();
            const stored = await createStoredTable(eventStore);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Balkon", isActive: false, reason: "test"});
            expect(result.name).toBe("Balkon");
            expect(result.isActive).toBe(false);
        });

        test("existing reservation is not affected by table name change", async () => {
            const {eventStore, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(eventStore);
            const reservation = await createReservationForTable(reservationRepository, stored.id);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Balkon", isActive: true, reason: "test"});
            expect(result.name).toBe("Balkon");
            expect(result.isActive).toBe(true);
            const updatedReservation = reservationRepository.getById(reservation.id);
            if (!updatedReservation) {
                throw new Error("Reservation not found");
            }
            expect(updatedReservation).toBeDefined();
            expect(updatedReservation?.tables?.[0].tableId).toBe(stored.id);
        });

        test("deactivating table with affected reservations is blocked", async () => {
            const {eventStore, tableView, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(eventStore, {isActive: true});
            const reservation = await createReservationForTable(
                reservationRepository,
                stored.id,
                new Date(Date.now() + 60_000)
            );

            await expect(controller.changeTableStatus({
                tableId: stored.id,
                name: "Fenster",
                isActive: false,
                reason: "test"
            })).rejects.toThrow("because it has 1 affected reservations");

            const currentTable = await tableView.findTableById(stored.id);
            expect(currentTable?.isActive).toBe(true);
            const updatedReservation = reservationRepository.getById(reservation.id);
            expect(updatedReservation).toBeDefined();
            expect(updatedReservation?.id).toBe(reservation.id);
            expect(updatedReservation?.tables?.[0].tableId).toBe(stored.id);
        });

        test("reactivating table keeps existing reservation link", async () => {
            const {eventStore, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(eventStore, {isActive: false});
            const reservation = await createReservationForTable(reservationRepository, stored.id);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Fenster", isActive: true, reason: "test"});

            expect(result.isActive).toBe(true);
            const updatedReservation = reservationRepository.getById(reservation.id);
            expect(updatedReservation).toBeDefined();
            expect(updatedReservation?.id).toBe(reservation.id);
            expect(updatedReservation?.tables?.[0].tableId).toBe(stored.id);
        });

        test.each<[TableSetupStatus]>([
            ["BROKEN"], ["MISSING"], ["UNKNOWN"]
        ])("changes setup status to %s", async (setupStatus: TableSetupStatus) => {
            const {eventStore, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(eventStore, {setupStatus: "SET_UP"});
            const reservation = await createReservationForTable(reservationRepository, stored.id);

            const result = await controller.changeTableStatus({
                tableId: stored.id,
                tableStatus: setupStatus,
                name: "Tisch 7",
                isActive: true,
                reason: "test"
            });

            expect(result.setupStatus).toBe(setupStatus);
            const updatedReservation = reservationRepository.getById(reservation.id);
            expect(updatedReservation?.tables?.[0].tableId).toBe(stored.id);
        });
    });

});
