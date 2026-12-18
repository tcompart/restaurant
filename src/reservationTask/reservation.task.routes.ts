import {Request, Response} from "express";
import {ReservationTaskController} from "./reservation.task.ctrl";
import ReservationTaskService from "./reservation.task.service";
import {ReservationTaskStatus} from "./reservationTask";
import {TableViewService} from "../table/history/table.view.service";
import {
    getReservationRepository,
    getReservationTaskRepository,
    getTableEventStore
} from "../bootstrap/service-injection";
import {BadRequest, ReservationTaskBlockedError} from "../error/errorHandling";
import {sendError, sendJson} from "../http/response";

export function getReservationTaskController(
    taskRepo = getReservationTaskRepository(),
    tableEvents = getTableEventStore(),
    reservationRepo = getReservationRepository()
) {
    return new ReservationTaskController(new ReservationTaskService(taskRepo, new TableViewService(tableEvents), reservationRepo));
}

function parseReservationTaskFilter(query: Request['query']): { status?: ReservationTaskStatus; from?: string; to?: string } {
    const {status, from, to} = query;
    if (status !== undefined && status !== "OPEN" && status !== "DONE") {
        throw new BadRequest("Invalid task status", "400");
    }
    if ((from !== undefined && typeof from !== "string") || (to !== undefined && typeof to !== "string")) {
        throw new BadRequest("Invalid task date range", "400");
    }
    return {
        status: status as ReservationTaskStatus | undefined,
        from: from as string | undefined,
        to: to as string | undefined,
    };
}

export function getReservationTasksRoute() {
    return async (req: Request, res: Response) => {
        try {
            const tasks = await getReservationTaskController().listTasks(parseReservationTaskFilter(req.query));
            sendJson(res, 200, {tasks});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function completeReservationTaskRoute() {
    return async (req: Request, res: Response) => {
        const {taskId} = req.params;
        if (typeof taskId !== "string" || taskId.trim() === "") {
            return sendError(res, new BadRequest("Invalid task id", "400"));
        }
        try {
            const task = await getReservationTaskController().completeTask(taskId);
            sendJson(res, 200, {task});
        } catch (error) {
            if (error instanceof ReservationTaskBlockedError) {
                return sendJson(res, 409, {blockedHints: error.blockedHints});
            }
            sendError(res, error);
        }
    };
}
