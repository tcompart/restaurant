import {ListReservationTaskFilter, ReservationTaskRepository} from "./reservation.task.repository";
import {ReservationTaskEntity, ReservationTaskStatus, TaskDto} from "./reservationTask";
import {TableRepository} from "../table/table.repository";
import {InMemoryReservationRepository, ReservationRepository} from "../reservation/reservation.repository";
import {CompletionBlocker, ReservationTaskCompletionPolicy} from "./reservation.task.completion.policy";
import {ReservationTaskBlockedError} from "../error/errorHandling";

export default class ReservationTaskService {
    private readonly taskRepository: ReservationTaskRepository;
    private readonly tableRepository: TableRepository;
    private readonly reservationRepository: ReservationRepository;
    private readonly completionPolicy = new ReservationTaskCompletionPolicy();

    constructor(
        taskRepository: ReservationTaskRepository,
        tableRepository: TableRepository,
        reservationRepository: ReservationRepository = new InMemoryReservationRepository()
    ) {
        this.taskRepository = taskRepository;
        this.tableRepository = tableRepository;
        this.reservationRepository = reservationRepository;
    }

    async listTasks(filter?: { status?: ReservationTaskStatus; from?: string; to?: string }): Promise<TaskDto[]> {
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
        return Promise.all((await this.taskRepository.list(listFilter)).map(task => this.toTaskDto(task)));
    }

    async completeTask(taskId: string): Promise<ReservationTaskEntity> {
        const task = (await this.taskRepository.list()).find(item => item.id === taskId);
        if (!task) {
            throw new Error("Task not found or already done");
        }

        const tables = await Promise.all(task.tableIds.map(tableId => this.tableRepository.getById(tableId)));
        let blockedHints = this.completionPolicy.getBlockedHints(task, tables, []);
        if (blockedHints.length === 0 && task.taskType === "PREPARE_COMBINATION") {
            const reservations = await this.reservationRepository.read(task.dueAt);
            blockedHints = this.completionPolicy.getBlockedHints(task, tables, reservations);
        }

        if (blockedHints.length > 0) {
            throw new ReservationTaskBlockedError(blockedHints);
        }

        const completed = await this.taskRepository.complete(taskId, undefined);
        if (!completed) {
            throw new Error("Task not found or already done");
        }
        return completed
    }

    async toTaskDto(task: ReservationTaskEntity, blockedHints?: CompletionBlocker[]): Promise<TaskDto> {
        if (!blockedHints) {
            const tables = await Promise.all(task.tableIds.map(tableId => this.tableRepository.getById(tableId)));
            blockedHints = this.completionPolicy.getBlockedHints(task, tables, []);
            if (blockedHints.length === 0 && task.taskType === "PREPARE_COMBINATION") {
                const reservations = await this.reservationRepository.read(task.dueAt);
                blockedHints = this.completionPolicy.getBlockedHints(task, tables, reservations);
            }
        }
        return {
            id: task.id,
            reservationId: task.reservationId,
            tableIds: task.tableIds,
            taskType: task.taskType,
            status: task.status,
            reason: task.reason,
            dueAt: task.dueAt.toISOString(),
            note: task.note,
            createdBy: task.createdBy,
            createdAt: task.createdAt.toISOString(),
            version: task.version,
            blockedHints: blockedHints
        };
    }

}