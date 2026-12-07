import {
    CreateReservationTaskInput,
    newReservationTaskEntity,
    ReservationTaskEntity,
    ReservationTaskStatus
} from "./reservationTask";

export type ListReservationTaskFilter = {
    status?: ReservationTaskStatus;
    from?: Date;
    to?: Date;
};

export interface ReservationTaskRepository {
    create(input: CreateReservationTaskInput): Promise<ReservationTaskEntity>;
    list(filter?: ListReservationTaskFilter): Promise<ReservationTaskEntity[]>;
    complete(taskId: string, expectedVersion?: number): Promise<ReservationTaskEntity | null>;
}

export class InMemoryReservationTaskRepository extends Array<ReservationTaskEntity> implements ReservationTaskRepository {
    async create(input: CreateReservationTaskInput): Promise<ReservationTaskEntity> {
        const task = newReservationTaskEntity(input);
        this.push(task);
        return task;
    }

    async list(filter?: ListReservationTaskFilter): Promise<ReservationTaskEntity[]> {
        return this
            .filter(task => {
                if (filter?.status && task.status !== filter.status) return false;
                if (filter?.from && task.dueAt < filter.from) return false;
                return !filter?.to || task.dueAt <= filter.to;
            })
            .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
            .map(task => {
                const copy = newReservationTaskEntity({
                    reservationId: task.reservationId,
                    tableIds: task.tableIds,
                    taskType: task.taskType,
                    reason: task.reason,
                    dueAt: new Date(task.dueAt),
                    note: task.note,
                    createdBy: task.createdBy
                });
                copy.id = task.id;
                copy.status = task.status;
                copy.createdAt = new Date(task.createdAt);
                copy.version = task.version;
                return copy;
            });
    }

    async complete(taskId: string, expectedVersion?: number): Promise<ReservationTaskEntity | null> {
        const task = this.find(item => item.id === taskId);
        if (!task || task.status === "DONE") {
            return null;
        }
        if (typeof expectedVersion === "number" && task.version !== expectedVersion) {
            return null;
        }
        task.status = "DONE";
        task.version += 1;
        return task;
    }
}



