import {ListReservationTaskFilter, ReservationTaskRepository} from "./reservation.task.repository";
import {ReservationTaskEntity, ReservationTaskStatus} from "./reservationTask";
import {TableRepository} from "../table/table.repository";
import {InMemoryReservationRepository, ReservationRepository} from "../reservation/reservation.repository";
import {ReservationTaskCompletionPolicy} from "./reservation.task.completion.policy";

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

        const tables = await Promise.all(task.tableIds.map(tableId => this.tableRepository.getById(tableId)));
        this.completionPolicy.assertTablesAllowCompletion(task, tables);
        if (task.taskType === "PREPARE_COMBINATION") {
            const reservations = await this.reservationRepository.read(task.dueAt);
            this.completionPolicy.assertCombinationReservationsAllowCompletion(task, reservations);
        }

        const completed = await this.taskRepository.complete(taskId, undefined);
        if (!completed) {
            throw new Error("Task not found or already done");
        }
        return completed;
    }

}