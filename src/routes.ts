import {Request, Response} from 'express';
import {ReservationController} from "./reservation/reservation.ctlr";
import {TableController} from "./table/table.ctrl";
import {ReservationTaskController} from "./reservationTask/reservation.task.ctrl";
import {ReservationTaskStatus} from "./reservationTask/reservationTask";
import {Default} from "./configuration/configuration";
import {
    getReservationRepository,
    getReservationTaskRepository,
    getTableEventStore
} from "./bootstrap/service-injection";
import {BadRequest, ErrorHandling, ReservationTaskBlockedError} from "./error/errorHandling";
import ReservationTaskService from "./reservationTask/reservation.task.service";
import {TableViewService} from "./table/history/table.view.service";


export const configuration = new Default();

export function getReservationController(
    reservationRepo = getReservationRepository(),
    tableEvents = getTableEventStore(),
    taskRepo = getReservationTaskRepository()
) {
    return new ReservationController(reservationRepo, new TableViewService(tableEvents), configuration, taskRepo);
}

export function getTableController(
    tableEvents = getTableEventStore(),
    reservationRepo = getReservationRepository()
) {
    return new TableController(tableEvents, reservationRepo, configuration.seatingDuration);
}

export function getReservationTaskController(
    taskRepo = getReservationTaskRepository(),
    tableEvents = getTableEventStore(),
    reservationRepo = getReservationRepository()
) {
    return new ReservationTaskController(new ReservationTaskService(taskRepo, new TableViewService(tableEvents), reservationRepo));
}

export function createReservationRoute() {
    return async (req: Request, res: Response) => {
        try {
            const {id, status} = await getReservationController().post(req.body);
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(201);
            res.send(JSON.stringify({msg: "Reservation accepted.", id, status}));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}

export function getReservationRoute() {
    return async (req: Request, res: Response) => {
        const {id} = req.params;
        if (typeof id !== "string") {
            return new ErrorHandling(res).onRejected(new BadRequest("Invalid reservation request", "400"));
        }
        try {
            const reservation = await getReservationController().getById(id);
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(200);
            res.send(JSON.stringify({reservation}));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}

export function changeReservationStatusRoute() {
    return async (req: Request, res: Response) => {
        const {id} = req.params;
        const {status} = req.body ?? {};
        if (typeof id !== "string" || typeof status !== "string") {
            return new ErrorHandling(res).onRejected(new BadRequest("Invalid reservation status request", "400"));
        }
        try {
            const reservation = await getReservationController().changeStatus(id, status);
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(200);
            res.send(JSON.stringify({reservation}));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}

export function createAvailabilityRoute() {
    return (req: Request, res: Response) => {
        const {at, quantity} = req.query;
        if (at === undefined) {
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(400);
            return res.send(JSON.stringify({error: "Missing required field 'at'."}));
        }
        if (typeof at !== 'string' || typeof quantity !== 'string' || !/^\d+$/.test(quantity)) {
            return new ErrorHandling(res).onRejected(new BadRequest("Invalid availability query", "400"));
        }
        return getReservationController().checkAvailability(at, Number(quantity))
                .then(available => {
                    res.setHeader('Content-Type', 'application/json;charset=utf-8');
                    res.status(200);
                    res.send(JSON.stringify({available}));
                })
                .catch(new ErrorHandling(res).onRejected);
    };
}

export function createCalendarRoute() {
    return (req: Request, res: Response) => {
        const {from, to, quantity} = req.query;
        if (from === undefined || to === undefined) {
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(400);
            return res.send(JSON.stringify({error: "Missing required field 'from' or 'to'."}));
        }
        if (typeof from !== 'string' || typeof to !== 'string' ||
            typeof quantity !== 'string' || !/^\d+$/.test(quantity)) {
            return new ErrorHandling(res).onRejected(new BadRequest("Invalid calendar query", "400"));
        }
        return getReservationController().checkAvailabilityFromTo(from, to, Number(quantity))
            .then(availableDates => {
                res.setHeader('Content-Type', 'application/json;charset=utf-8');
                res.status(200);
                res.send(JSON.stringify({available: availableDates}));
            })
            .catch(new ErrorHandling(res).onRejected);
    };
}


export function getReservationsRoute() {
    return (req: any, res: any) => {
        res.setHeader('Content-Type', 'application/json;charset=utf-8');
        res.status(200);
        getReservationController().get()
            .then(reservations => res.send({"reservations": reservations}))
            .catch(err => res.send(err));
    };
}

export function getTablesRoute() {
    return async (_req: Request, res: Response) => {
        try {
            const tables = await getTableController().getAllTables();
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(200);
            res.send(JSON.stringify({tables}));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}

function isValidTableChange(body: Record<string, unknown>): boolean {
    const {name, isActive, reason, tableStatus, communityTable} = body;
    return typeof name === "string"
        && typeof isActive === "boolean"
        && typeof reason === "string"
        && (tableStatus === undefined || typeof tableStatus === "string")
        && (communityTable === undefined || typeof communityTable === "boolean");
}

export function changeTableStatusRoute() {
    return async (req: Request, res: Response) => {
        const {tableId} = req.params;
        const body = req.body ?? {};
        if (typeof tableId !== "string" || !isValidTableChange(body)) {
            return new ErrorHandling(res).onRejected(new BadRequest("Invalid table status update request", "400"));
        }
        const {name, isActive, reason, tableStatus, communityTable} = body;
        try {
            const table = await getTableController().changeTableStatus({tableId, name, isActive, reason, tableStatus, communityTable});
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(200);
            res.send(JSON.stringify({table}));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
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
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(200);
            res.send(JSON.stringify({tasks}));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}

export function completeReservationTaskRoute() {
    return async (req: Request, res: Response) => {
        const {taskId} = req.params;
        if (typeof taskId !== "string" || taskId.trim() === "") {
            return new ErrorHandling(res).onRejected(new BadRequest("Invalid task id", "400"));
        }
        try {
            const task = await getReservationTaskController().completeTask(taskId);
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(200);
            res.send(JSON.stringify({task}));
        } catch (error) {
            if (error instanceof ReservationTaskBlockedError) {
                res.setHeader('Content-Type', 'application/json;charset=utf-8');
                res.status(409);
                return res.send(JSON.stringify({blockedHints: error.blockedHints}));
            }
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}
