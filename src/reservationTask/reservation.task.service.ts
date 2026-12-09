import {ListReservationTaskFilter, ReservationTaskRepository} from "./reservation.task.repository";
import {ReservationTaskEntity, ReservationTaskStatus, ReservationTaskType} from "./reservationTask";
import Table from "../table/table";
import {TableRepository} from "../table/table.repository";

const TASK_COMPLETION_RULES: Partial<Record<ReservationTaskType, (tables: (Table | null)[]) => string | null>> = {
    CLARIFY_TABLE_STATUS: (tables) =>
        tables.some(table => table?.setupStatus === "UNKNOWN")
            ? "Cannot complete clarification task while table status is UNKNOWN"
            : null,
    PREPARE_TABLE: (tables) =>
        tables.some(table => table?.setupStatus !== "SET_UP")
            ? "Cannot complete preparation task while table status is not SET_UP"
            : null,
};


export default class ReservationTaskService {
    private readonly taskRepository: ReservationTaskRepository;
    private readonly tableRepository: TableRepository;

    constructor(taskRepository: ReservationTaskRepository, tableRepository: TableRepository) {
        this.taskRepository = taskRepository;
        this.tableRepository = tableRepository;
    }

    async listTasks(filter?: { status?: ReservationTaskStatus; from?: string; to?: string }): Promise<ReservationTaskEntity[]> {
        const listFilter: ListReservationTaskFilter = {};
        if (filter?.status) listFilter.status = filter.status;
        if (filter?.from) {
            const from = new Date(filter.from);
            if (Number.isNaN(from.getTime())) throw new Error("from must be a valid ISO date");
            listFilter.from = from;
        }
        if (filter?.to) {
            const to = new Date(filter.to);
            if (Number.isNaN(to.getTime())) throw new Error("to must be a valid ISO date");
            listFilter.to = to;
        }
        return this.taskRepository.list(listFilter);
    }

    async completeTask(taskId: string): Promise<ReservationTaskEntity> {
        const task = (await this.taskRepository.list()).find(item => item.id === taskId);
        if (!task) {
            throw new Error("Task not found or already done");
        }

        await this.assertCompletionPreconditions(task);

        const completed = await this.taskRepository.complete(taskId, undefined);
        if (!completed) {
            throw new Error("Task not found or already done");
        }
        return completed;
    }

    private async assertCompletionPreconditions(task: ReservationTaskEntity): Promise<void> {
        const rule = TASK_COMPLETION_RULES[task.taskType];
        if (!rule) {
            return;
        }
        const tables = await Promise.all(task.tableIds.map(tableId => this.tableRepository.getById(tableId)));
        const error = rule(tables);
        if (error) {
            throw new Error(error);
        }
    }
}