import {ReservationTaskController} from "./reservation.task.ctrl";
import ReservationTaskService from "./reservation.task.service";
import {InMemoryReservationTaskRepository} from "./reservation.task.repository";
import {InMemoryTableRepository} from "../table/table.repository";
import {TableDto, TableSetupStatus} from "../table/table";
import {ReservationTaskBlockedError} from "../error/errorHandling";

const createFixture = () => {
    const taskRepository = new InMemoryReservationTaskRepository();
    const tableRepository = new InMemoryTableRepository();
    const controller = new ReservationTaskController(new ReservationTaskService(taskRepository, tableRepository));
    return {taskRepository, tableRepository, controller};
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

describe("ReservationTaskController", () => {
    const expectBlockedHints = async (
        completion: Promise<unknown>,
        expected: Array<Partial<{ code: string; tableIds: string[]; message: string }>>
    ) => {
        await expect(completion).rejects.toBeInstanceOf(ReservationTaskBlockedError);
        await expect(completion).rejects.toMatchObject({
            blockedHints: expected.map(hint => expect.objectContaining(hint))
        });
    };

    test("lists only open tasks when requested", async () => {
        const {tableRepository, controller, taskRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "SET_UP"});
        const task = await taskRepository.create({
            reservationId: "reservation-4",
            tableIds: [table.id],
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
        const {tableRepository, controller, taskRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "SET_UP"});
        const task = await taskRepository.create({
            reservationId: "reservation-5",
            tableIds: [table.id],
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
        const {tableRepository, controller, taskRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "SET_UP"});
        const task = await taskRepository.create({
            reservationId: "reservation-6",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Set up table",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "host"
        });

        await controller.completeTask(task.id);

        await expect(controller.completeTask(task.id)).rejects.toThrow("Task not found or already done");
    });

    test("lists tasks in a dueAt date range", async () => {
        const {tableRepository, controller, taskRepository} = createFixture();
        const table = await createStoredTable(tableRepository);

        await taskRepository.create({
            reservationId: "reservation-7",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Early task",
            dueAt: new Date("2030-01-15T10:00:00.000Z"),
            createdBy: "system"
        });
        await taskRepository.create({
            reservationId: "reservation-8",
            tableIds: [table.id],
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
        const {tableRepository, controller, taskRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "UNKNOWN", name: "Tisch 11"});

        const task = await taskRepository.create({
            reservationId: "reservation-9",
            tableIds: [table.id],
            taskType: "CLARIFY_TABLE_STATUS",
            reason: "Clarify setup status before service",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        await expectBlockedHints(controller.completeTask(task.id), [{
            code: "TABLE_STATUS_UNKNOWN",
            tableIds: [table.id]
        }]);

        const updatedTable = await tableRepository.getById(table.id);
        if (!updatedTable) {
            throw new Error("Table not found");
        }
        updatedTable.setupStatus = "SET_UP";
        await tableRepository.upsert(updatedTable);

        const completed = await controller.completeTask(task.id);
        expect(completed.status).toBe("DONE");
    });

    test("blocks preparation task completion while table is not SET_UP", async () => {
        const {tableRepository, controller, taskRepository} = createFixture();
        const table = await createStoredTable(tableRepository, {setupStatus: "STORED", name: "Tisch 12"});

        const task = await taskRepository.create({
            reservationId: "reservation-10",
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Prepare table before reservation",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        await expectBlockedHints(controller.completeTask(task.id), [{
            code: "TABLE_NOT_SET_UP",
            tableIds: [table.id]
        }]);

        const updatedTable = await tableRepository.getById(table.id);
        if (!updatedTable) {
            throw new Error("Table not found");
        }
        updatedTable.setupStatus = "SET_UP";
        await tableRepository.upsert(updatedTable);

        const completed = await controller.completeTask(task.id);
        expect(completed.status).toBe("DONE");
    });
});
