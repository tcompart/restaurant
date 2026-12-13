import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {TableController} from "./table.ctrl";
import {InMemoryTableRepository} from "./table.repository";
import {TableDto, TableSetupStatus} from "./table";
import {InMemoryReservationRepository} from "../reservation/reservation.repository";
import {Configuration, Default} from "../configuration/configuration";
import {ReservationDTO} from "../reservation/reservation";
import {TimeOfDay} from "../time/timeOfDay";

dayjs.extend(duration);

const createFixture = (configuration: Configuration = new Default()) => {
    const repository = new InMemoryTableRepository();
    const reservationRepository = new InMemoryReservationRepository()
    const controller = new TableController(repository, reservationRepository, configuration);
    return {repository, reservationRepository, controller};
};

const createStoredTable = async (
    repository: InMemoryTableRepository,
    overrides: Partial<{
        minCapacity: number;
        maxCapacity: number;
        name: string;
        isActive: boolean;
        setupStatus: TableSetupStatus;
    }> = {}
) => repository.upsert(new TableDto({
    minCapacity: 1,
    maxCapacity: 4,
    name: "Fenster",
    isActive: true,
    ...overrides
}));

const createReservationForTable = (
    reservationRepository: InMemoryReservationRepository,
    tableId: string,
    at: Date = new Date()
) => reservationRepository.create(new ReservationDTO(at.toISOString(), "me@myself.com", "Me Myself", 2, [{tableId}]));

describe("TableController", () => {
    describe("initialization", () => {
        test("can be constructed with the default configuration", async () => {
            const controller = new TableController(new InMemoryTableRepository());

            await expect(controller.getAllTables()).resolves.toEqual([]);
        });
    })

    describe("getAllTables", () => {
        test("returns tables from the repository using the supplied configuration", async () => {
            const {repository, reservationRepository} = createFixture();
            const stored = await createStoredTable(repository);
            const configuration: Configuration = {
                tables: [new TableDto({minCapacity: 1, maxCapacity: 2, name: "Not in repository"})],
                opens: new TimeOfDay(8),
                lastSeating: new TimeOfDay(20, 30),
                seatingDuration: dayjs.duration({minutes: 100})
            };

            const result = await new TableController(repository, reservationRepository, configuration).getAllTables();

            expect(result).toEqual([stored]);
        });

        test("propagates repository read errors", async () => {
            const repository = new InMemoryTableRepository();
            const failure = new Error("Database unavailable");
            jest.spyOn(repository, "getAll").mockRejectedValue(failure);

            await expect(new TableController(repository).getAllTables()).rejects.toBe(failure);
        });
    });

    describe('change tables', () => {

        test("propagates repository write errors", async () => {
            const repository = new InMemoryTableRepository();
            const failure = new Error("Table 1 not found");
            jest.spyOn(repository, "upsert").mockRejectedValue(failure);

            await expect(new TableController(repository).changeTableStatus({tableId: "1", name: "Fenster", isActive: true, reason: "test"})).rejects.toStrictEqual(failure);
        });

        test("returns the updated table from the repository", async () => {
            const {repository, controller} = createFixture();
            const stored = await createStoredTable(repository);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Fenster", isActive: true, reason: "test"});

            expect(result).toEqual(stored);
        });

        test("changes the table name and active status", async () => {
            const {repository, controller} = createFixture();
            const stored = await createStoredTable(repository);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Balkon", isActive: false, reason: "test"});
            expect(result.name).toBe("Balkon");
            expect(result.isActive).toBe(false);
        });

        test("existing reservation is not affected by table name change", async () => {
            const {repository, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(repository);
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
            const {repository, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(repository, {isActive: true});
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

            const currentTable = await repository.getById(stored.id);
            expect(currentTable?.isActive).toBe(true);
            const updatedReservation = reservationRepository.getById(reservation.id);
            expect(updatedReservation).toBeDefined();
            expect(updatedReservation?.id).toBe(reservation.id);
            expect(updatedReservation?.tables?.[0].tableId).toBe(stored.id);
        });

        test("reactivating table keeps existing reservation link", async () => {
            const {repository, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(repository, {isActive: false});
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
            const {repository, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(repository, {setupStatus: "SET_UP"});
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
