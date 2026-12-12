import ReservationTaskService from "./reservation.task.service";
import {ReservationTaskEntity, ReservationTaskStatus, TaskDto} from "./reservationTask";

export interface ListReservationTaskRequest {
    status?: ReservationTaskStatus;
    from?: string;
    to?: string;
}

export class ReservationTaskController {
    private readonly _service: ReservationTaskService;

    constructor(service: ReservationTaskService) {
        this._service = service;
    }

    listTasks(requestBody?: ListReservationTaskRequest): Promise<TaskDto[]> {
        return this._service.listTasks(requestBody);
    }

    completeTask(taskId: string): Promise<ReservationTaskEntity> {
        return this._service.completeTask(taskId);
    }
}