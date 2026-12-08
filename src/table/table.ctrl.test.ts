import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {TableController} from "./table.ctrl";
import {InMemoryTableRepository} from "./table.repository";
import {TableDto, TableSetupStatus} from "./table";
import {InMemoryReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {InMemoryReservationRepository} from "../reservation/reservation.repository";
import {Configuration, Default} from "../configuration/configuration";
import {ReservationDTO} from "../reservation/reservation";
import {TimeOfDay} from "../time/timeOfDay";

dayjs.extend(duration);

const createFixture = (configuration: Configuration = new Default()) => {
    const repository = new InMemoryTableRepository();
    const reservationRepository = new InMemoryReservationRepository()
    const taskRepository = new InMemoryReservationTaskRepository();
    const controller = new TableController(repository, reservationRepository, configuration, taskRepository);
    return {repository, reservationRepository, taskRepository, controller};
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

const createReservationForTable = (reservationRepository: InMemoryReservationRepository, tableId: string) =>
    reservationRepository.create(new ReservationDTO(new Date().toISOString(), "me@myself.com", "Me Myself", 2, [{tableId}]));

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

        test.each([
            ["deactivating table keeps existing reservation link", true, false],
            ["reactivating table keeps existing reservation link", false, true],
        ])("%s", async (_label, initialIsActive: boolean, newIsActive: boolean) => {
            const {repository, reservationRepository, controller} = createFixture();
            const stored = await createStoredTable(repository, {isActive: initialIsActive});
            const reservation = await createReservationForTable(reservationRepository, stored.id);

            const result = await controller.changeTableStatus({tableId: stored.id, name: "Fenster", isActive: newIsActive, reason: "test"});

            expect(result.isActive).toBe(newIsActive);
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

    describe("tasks", () => {
        test("lists only open tasks when requested", async () => {
            const {repository, controller, taskRepository} = createFixture();
            const stored = await createStoredTable(repository, {setupStatus: "SET_UP"});
            const task = await taskRepository.create({
                reservationId: "reservation-4",
                tableIds: [stored.id],
                taskType: "PREPARE_TABLE",
                reason: "Set up table",
                dueAt: new Date("2030-01-15T12:00:00.000Z"),
                createdBy: "host"
            });
            await controller.completeTask(task.id);

            const openTasks = await controller.listTasks({status: "OPEN"});
            expect(openTasks).toEqual([]);
        });

        test("completes task with optimistic locking and increments version", async () => {
            const {repository, controller, taskRepository} = createFixture();
            const stored = await createStoredTable(repository, {setupStatus: "SET_UP"});
            const task = await taskRepository.create({
                reservationId: "reservation-5",
                tableIds: [stored.id],
                taskType: "PREPARE_TABLE",
                reason: "Set up table",
                dueAt: new Date("2030-01-15T12:00:00.000Z"),
                createdBy: "host"
            });

            const completed = await controller.completeTask(task.id);

            expect(completed.status).toBe("DONE");
            expect(completed.version).toBe(2);
        });

        test("rejects completion when task is already done", async () => {
            const {repository, controller, taskRepository} = createFixture();
            const stored = await createStoredTable(repository, {setupStatus: "SET_UP"});
            const task = await taskRepository.create({
                reservationId: "reservation-6",
                tableIds: [stored.id],
                taskType: "PREPARE_TABLE",
                reason: "Set up table",
                dueAt: new Date("2030-01-15T12:00:00.000Z"),
                createdBy: "host"
            });

            await controller.completeTask(task.id);

            await expect(controller.completeTask(task.id)).rejects.toThrow("Task not found or already done");
        });

        test("lists tasks in a dueAt date range", async () => {
            const {repository, controller, taskRepository} = createFixture();
            const stored = await createStoredTable(repository);

            await taskRepository.create({
                reservationId: "reservation-7",
                tableIds: [stored.id],
                taskType: "PREPARE_TABLE",
                reason: "Early task",
                dueAt: new Date("2030-01-15T10:00:00.000Z"),
                createdBy: "system"
            });
            await taskRepository.create({
                reservationId: "reservation-8",
                tableIds: [stored.id],
                taskType: "PREPARE_TABLE",
                reason: "In-range task",
                dueAt: new Date("2030-01-15T12:00:00.000Z"),
                createdBy: "system"
            });

            const result = await controller.listTasks({
                from: "2030-01-15T11:00:00.000Z",
                to: "2030-01-15T13:00:00.000Z"
            });

            expect(result).toHaveLength(1);
            expect(result[0].reservationId).toBe("reservation-8");
        });

        test("blocks clarification task completion while table is UNKNOWN", async () => {
            const {repository, controller, taskRepository} = createFixture();
            const table = await createStoredTable(repository, {setupStatus: "UNKNOWN", name: "Tisch 11"});

            const task = await taskRepository.create({
                reservationId: "reservation-9",
                tableIds: [table.id],
                taskType: "CLARIFY_TABLE_STATUS",
                reason: "Clarify setup status before service",
                dueAt: new Date("2030-01-15T12:00:00.000Z"),
                createdBy: "system"
            });

            await expect(controller.completeTask(task.id))
                .rejects.toThrow("Cannot complete clarification task while table status is UNKNOWN");

            await controller.changeTableStatus({
                tableId: table.id,
                name: table.name,
                isActive: true,
                reason: "Table confirmed as prepared",
                tableStatus: "SET_UP"
            });

            const completed = await controller.completeTask(task.id);
            expect(completed.status).toBe("DONE");
        });

        test("blocks preparation task completion while table is not SET_UP", async () => {
            const {repository, controller, taskRepository} = createFixture();
            const table = await createStoredTable(repository, {setupStatus: "STORED", name: "Tisch 12"});

            const task = await taskRepository.create({
                reservationId: "reservation-10",
                tableIds: [table.id],
                taskType: "PREPARE_TABLE",
                reason: "Prepare table before reservation",
                dueAt: new Date("2030-01-15T12:00:00.000Z"),
                createdBy: "system"
            });

            await expect(controller.completeTask(task.id))
                .rejects.toThrow("Cannot complete preparation task while table status is not SET_UP");

            await controller.changeTableStatus({
                tableId: table.id,
                name: table.name,
                isActive: true,
                reason: "Table prepared by staff",
                tableStatus: "SET_UP"
            });

            const completed = await controller.completeTask(task.id);
            expect(completed.status).toBe("DONE");
        });
    });
});
