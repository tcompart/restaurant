import {ReservationTaskController} from "./reservation.task.ctrl";
import ReservationTaskService from "./reservation.task.service";
import {InMemoryReservationTaskRepository} from "./reservation.task.repository";
import {TableSetupStatus} from "../table/table";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import {changeSetupStatus, storeTable} from "../table/table.test.fixture";
import {ReservationTaskBlockedError} from "../error/errorHandling";

const createFixture = () => {
    const taskRepository = new InMemoryReservationTaskRepository();
    const eventStore = new InMemoryEventStore();
    const controller = new ReservationTaskController(new ReservationTaskService(taskRepository, new TableViewService(eventStore)));
    return {taskRepository, eventStore, controller};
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
        const {eventStore, controller, taskRepository} = createFixture();
        const table = await createStoredTable(eventStore, {setupStatus: "SET_UP"});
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
        const {eventStore, controller, taskRepository} = createFixture();
        const table = await createStoredTable(eventStore, {setupStatus: "SET_UP"});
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
        const {eventStore, controller, taskRepository} = createFixture();
        const table = await createStoredTable(eventStore, {setupStatus: "SET_UP"});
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
        const {eventStore, controller, taskRepository} = createFixture();
        const table = await createStoredTable(eventStore);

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
        const {eventStore, controller, taskRepository} = createFixture();
        const table = await createStoredTable(eventStore, {setupStatus: "UNKNOWN", name: "Tisch 11"});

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

        await changeSetupStatus(eventStore, table, "SET_UP");

        const completed = await controller.completeTask(task.id);
        expect(completed.status).toBe("DONE");
    });

    test("blocks preparation task completion while table is not SET_UP", async () => {
        const {eventStore, controller, taskRepository} = createFixture();
        const table = await createStoredTable(eventStore, {setupStatus: "STORED", name: "Tisch 12"});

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

        await changeSetupStatus(eventStore, table, "SET_UP");

        const completed = await controller.completeTask(task.id);
        expect(completed.status).toBe("DONE");
    });
});
