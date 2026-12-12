import ReservationTaskService from "./reservation.task.service";
import {InMemoryReservationTaskRepository} from "./reservation.task.repository";
import {InMemoryTableRepository} from "../table/table.repository";
import {TableDto, TableSetupStatus} from "../table/table";
import {InMemoryReservationRepository} from "../reservation/reservation.repository";
import {ReservationDTO} from "../reservation/reservation";
import {ReservationTaskBlockedError} from "../error/errorHandling";

const createFixture = () => {
    const taskRepository = new InMemoryReservationTaskRepository();
    const tableRepository = new InMemoryTableRepository();
    const reservationRepository = new InMemoryReservationRepository();
    const service = new ReservationTaskService(taskRepository, tableRepository, reservationRepository);
    return {taskRepository, tableRepository, reservationRepository, service};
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

describe("ReservationTaskService", () => {

    const expectBlockedHints = async (
        completion: Promise<unknown>,
        expected: Array<Partial<{ code: string; tableIds: string[]; message: string }>>
    ) => {
        await expect(completion).rejects.toBeInstanceOf(ReservationTaskBlockedError);
        await expect(completion).rejects.toMatchObject({
            blockedHints: expected.map(hint => expect.objectContaining(hint))
        });
    };

    test("lists tasks by status and dueAt range", async () => {
        const {service, taskRepository, tableRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "SET_UP"});

        await taskRepository.create({
            reservationId: "reservation-1",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Too early",
            dueAt: new Date("2030-01-15T10:00:00.000Z"),
            createdBy: "system"
        });
        await taskRepository.create({
            reservationId: "reservation-2",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "In range",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        const tasks = await service.listTasks({
            status: "OPEN",
            from: "2030-01-15T11:00:00.000Z",
            to: "2030-01-15T13:00:00.000Z"
        });

        expect(tasks).toHaveLength(1);
        expect(tasks[0].reservationId).toBe("reservation-2");
    });

    test("completes clarification after table status is resolved", async () => {
        const {service, taskRepository, tableRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "UNKNOWN", name: "Tisch 12"});

        const task = await taskRepository.create({
            reservationId: "reservation-4",
            tableIds: [table.id],
            taskType: "CLARIFY_TABLE_STATUS",
            reason: "Clarify setup status",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        const updatedTable = await tableRepository.getById(table.id);
        if (!updatedTable) {
            throw new Error("Table not found");
        }
        updatedTable.setupStatus = "SET_UP";
        await tableRepository.upsert(updatedTable);

        const completed = await service.completeTask(task.id);
        expect(completed.status).toBe("DONE");
        expect(completed.version).toBe(2);
    });

    test("completes preparation task once table is SET_UP", async () => {
        const {service, taskRepository, tableRepository, reservationRepository} = createFixture();
        const readReservations = jest.spyOn(reservationRepository, "read");
        const table = await createStoredTable(tableRepository, {setupStatus: "STORED", name: "Tisch 14"});

        const task = await taskRepository.create({
            reservationId: "reservation-6",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Prepare table",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        const updatedTable = await tableRepository.getById(table.id);
        if (!updatedTable) {
            throw new Error("Table not found");
        }
        updatedTable.setupStatus = "SET_UP";
        await tableRepository.upsert(updatedTable);

        const completed = await service.completeTask(task.id);
        expect(completed.status).toBe("DONE");
        expect(completed.version).toBe(2);
        expect(readReservations).not.toHaveBeenCalled();
    });

    test("completes combination task when all tables are SET_UP and free", async () => {
        const {service, taskRepository, tableRepository} = createFixture();
        const tableA = await createStoredTable(tableRepository, {setupStatus: "SET_UP", name: "Tisch E"});
        const tableB = await createStoredTable(tableRepository, {setupStatus: "SET_UP", name: "Tisch F"});

        const task = await taskRepository.create({
            reservationId: "reservation-9",
            tableIds: [tableA.id, tableB.id],
            taskType: "PREPARE_COMBINATION",
            reason: "Combine tables",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        const completed = await service.completeTask(task.id);
        expect(completed.status).toBe("DONE");
    });

    test("blocks clarification completion while table is UNKNOWN", async () => {
        const {service, taskRepository, tableRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "UNKNOWN", name: "Tisch 11"});

        const task = await taskRepository.create({
            reservationId: "reservation-3",
            tableIds: [table.id],
            taskType: "CLARIFY_TABLE_STATUS",
            reason: "Clarify setup status",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        await expectBlockedHints(service.completeTask(task.id), [{
            code: "TABLE_STATUS_UNKNOWN",
            tableIds: [table.id]
        }]);
    });

    test("blocks preparation completion while table is not SET_UP", async () => {
        const {service, taskRepository, tableRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "STORED", name: "Tisch 13"});

        const task = await taskRepository.create({
            reservationId: "reservation-5",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Prepare table",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        await expectBlockedHints(service.completeTask(task.id), [{
            code: "TABLE_NOT_SET_UP",
            tableIds: [table.id]
        }]);
    });

    test("blocks combination completion while any table is not SET_UP", async () => {
        const {service, taskRepository, tableRepository, reservationRepository} = createFixture();
        const readReservations = jest.spyOn(reservationRepository, "read");
        const complete = jest.spyOn(taskRepository, "complete");
        const tableA = await createStoredTable(tableRepository, {setupStatus: "STORED", name: "Tisch A"});
        const tableB = await createStoredTable(tableRepository, {setupStatus: "UNKNOWN", name: "Tisch B"});

        const task = await taskRepository.create({
            reservationId: "reservation-7",
            tableIds: [tableA.id, tableB.id],
            taskType: "PREPARE_COMBINATION",
            reason: "Combine tables",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        await expectBlockedHints(service.completeTask(task.id), [{
            code: "TABLE_NOT_SET_UP",
            tableIds: [tableA.id, tableB.id]
        }]);
        expect(readReservations).not.toHaveBeenCalled();
        expect(complete).not.toHaveBeenCalled();
    });

    test("blocks combination completion while any table is occupied", async () => {
        const {service, taskRepository, tableRepository, reservationRepository} = createFixture();
        const readReservations = jest.spyOn(reservationRepository, "read");
        const complete = jest.spyOn(taskRepository, "complete");
        const tableA = await createStoredTable(tableRepository, {setupStatus: "SET_UP", name: "Tisch C"});
        const tableB = await createStoredTable(tableRepository, {setupStatus: "SET_UP", name: "Tisch D"});

        const dueAt = new Date("2030-01-15T12:00:00.000Z");
        const task = await taskRepository.create({
            reservationId: "reservation-8",
            tableIds: [tableA.id, tableB.id],
            taskType: "PREPARE_COMBINATION",
            reason: "Combine tables",
            dueAt,
            createdBy: "system"
        });

        await reservationRepository.create(new ReservationDTO(
            dueAt.toISOString(),
            "occupied@example.com",
            "Occupied",
            2,
            [{tableId: tableA.id}]
        ));

        await expectBlockedHints(service.completeTask(task.id), [{
            code: "TABLE_OCCUPIED",
            tableIds: [tableA.id, tableB.id]
        }]);
        expect(readReservations).toHaveBeenCalledWith(dueAt);
        expect(complete).not.toHaveBeenCalled();
    });

    test("rejects second completion of already done task", async () => {
        const {service, taskRepository, tableRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "SET_UP"});
        const task = await taskRepository.create({
            reservationId: "reservation-10",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Prepare table",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        await service.completeTask(task.id);

        await expect(service.completeTask(task.id)).rejects.toThrow("Task not found or already done");
    });

    test("rejects invalid from filter", async () => {
        const {service} = createFixture();

        await expect(service.listTasks({from: "not-a-date"})).rejects.toThrow("from must be a valid ISO date");
    });

    test("rejects invalid to filter", async () => {
        const {service} = createFixture();

        await expect(service.listTasks({to: "not-a-date"})).rejects.toThrow("to must be a valid ISO date");
    });

    test("throws when completing unknown task", async () => {
        const {service} = createFixture();

        await expect(service.completeTask("missing-task")).rejects.toThrow("Task not found or already done");
    });
});
