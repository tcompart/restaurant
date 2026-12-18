import {
    CreateReservationTaskInput,
    newReservationTaskEntity,
    ReservationTaskEntity,
    ReservationTaskStatus
} from "./reservationTask";
import {createPrismaClient} from "../prisma/client";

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

export class DatabaseReservationTaskRepository implements ReservationTaskRepository {

    constructor(private readonly prisma = createPrismaClient()) {}

    async disconnect(): Promise<void> {
        await this.prisma.$disconnect();
    }

    async create(input: CreateReservationTaskInput): Promise<ReservationTaskEntity> {
        const entity = newReservationTaskEntity(input);
        await this.prisma.reservationTask.create({
            data: {
                id: entity.id,
                reservationId: entity.reservationId,
                taskType: entity.taskType,
                status: entity.status,
                reason: entity.reason,
                dueAt: entity.dueAt,
                note: entity.note,
                createdBy: entity.createdBy,
                createdAt: entity.createdAt,
                version: entity.version,
                tables: {
                    create: entity.tableIds.map(tableId => ({tableId}))
                }
            }
        });
        return entity;
    }

    async list(filter?: ListReservationTaskFilter): Promise<ReservationTaskEntity[]> {
        const tasks = await this.prisma.reservationTask.findMany({
            where: {
                status: filter?.status,
                dueAt: {
                    gte: filter?.from,
                    lte: filter?.to
                }
            },
            orderBy: {
                dueAt: "asc"
            },
            include: {
                tables: {
                    select: {
                        tableId: true
                    }
                }
            }
        });
        return tasks.map(task => {
            const copy = newReservationTaskEntity({
                reservationId: task.reservationId,
                tableIds: task.tables.map(t => t.tableId),
                taskType: task.taskType,
                reason: task.reason,
                dueAt: new Date(task.dueAt),
                note: task.note ? task.note : undefined,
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
        const task = await this.prisma.reservationTask.findUnique({ where: { id: taskId } });
        if (!task || task.status === "DONE") {
            return null;
        }
        if (typeof expectedVersion === "number" && task.version !== expectedVersion) {
            return null;
        }
        const updated = await this.prisma.reservationTask.update({
            where: { id: taskId },
            data: {
                status: "DONE",
                version: task.version + 1
            },
            include: {
                tables: {
                    select: {
                        tableId: true
                    }
                }
            }
        });
        const entity = newReservationTaskEntity({
            reservationId: updated.reservationId,
            tableIds: updated.tables.map(t => t.tableId),
            taskType: updated.taskType,
            reason: updated.reason,
            dueAt: new Date(updated.dueAt),
            note: updated.note ? updated.note : undefined,
            createdBy: updated.createdBy
        });
        entity.id = updated.id;
        entity.status = updated.status;
        entity.createdAt = new Date(updated.createdAt);
        entity.version = updated.version;
        return entity;
    }
}




