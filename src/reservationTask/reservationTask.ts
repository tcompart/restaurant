import * as crypto from "node:crypto";
import {CompletionBlocker} from "./reservation.task.completion.policy";

export type ReservationTaskType = "PREPARE_TABLE" | "CLARIFY_TABLE_STATUS" | "PREPARE_COMBINATION";
export type ReservationTaskStatus = "OPEN" | "DONE";

export type CreateReservationTaskInput = {
    reservationId: string;
    tableIds: string[];
    taskType: ReservationTaskType;
    reason: string;
    dueAt: Date;
    note?: string;
    createdBy: string;
};

export type ReservationTaskEntity = {
    id: string;
    reservationId: string;
    tableIds: string[];
    taskType: ReservationTaskType;
    status: ReservationTaskStatus;
    reason: string;
    dueAt: Date;
    note?: string;
    createdBy: string;
    createdAt: Date;
    version: number;
};

export type TaskDto = {
    id: string;
    reservationId: string;
    tableIds: string[];
    taskType: ReservationTaskType;
    status: ReservationTaskStatus;
    reason: string;
    dueAt: string;
    note?: string;
    createdBy: string;
    createdAt: string;
    version: number;
    blockedHints?: CompletionBlocker[];
}

export function newReservationTaskEntity(input: CreateReservationTaskInput): ReservationTaskEntity {
    return {
        id: crypto.randomUUID(),
        reservationId: input.reservationId,
        tableIds: [...input.tableIds],
        taskType: input.taskType,
        status: "OPEN",
        reason: input.reason,
        dueAt: input.dueAt,
        note: input.note,
        createdBy: input.createdBy,
        createdAt: new Date(),
        version: 1
    };
}


