import {Request, Response} from "express";
import {ReservationController} from "./reservation.ctlr";
import {TableViewService} from "../table/history/table.view.service";
import {
    getConfiguration,
    getReservationRepository,
    getReservationTaskRepository,
    getTableEventStore
} from "../bootstrap/service-injection";
import {BadRequest} from "../error/errorHandling";
import {sendError, sendJson} from "../http/response";

const PARTY_SIZE = /^\d+$/;

export function getReservationController(
    reservationRepo = getReservationRepository(),
    tableEvents = getTableEventStore(),
    taskRepo = getReservationTaskRepository()
) {
    return new ReservationController(reservationRepo, new TableViewService(tableEvents), getConfiguration(), taskRepo);
}

export function createReservationRoute() {
    return async (req: Request, res: Response) => {
        try {
            const {id, status} = await getReservationController().post(req.body);
            sendJson(res, 201, {msg: "Reservation accepted.", id, status});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function getReservationRoute() {
    return async (req: Request, res: Response) => {
        const {id} = req.params;
        if (typeof id !== "string") {
            return sendError(res, new BadRequest("Invalid reservation request", "400"));
        }
        try {
            const reservation = await getReservationController().getById(id);
            sendJson(res, 200, {reservation});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function changeReservationStatusRoute() {
    return async (req: Request, res: Response) => {
        const {id} = req.params;
        const {status} = req.body ?? {};
        if (typeof id !== "string" || typeof status !== "string") {
            return sendError(res, new BadRequest("Invalid reservation status request", "400"));
        }
        try {
            const reservation = await getReservationController().changeStatus(id, status);
            sendJson(res, 200, {reservation});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function createAvailabilityRoute() {
    return async (req: Request, res: Response) => {
        const {at, quantity} = req.query;
        if (at === undefined) {
            return sendJson(res, 400, {error: "Missing required field 'at'."});
        }
        if (typeof at !== 'string' || typeof quantity !== 'string' || !PARTY_SIZE.test(quantity)) {
            return sendError(res, new BadRequest("Invalid availability query", "400"));
        }
        try {
            const available = await getReservationController().checkAvailability(at, Number(quantity));
            sendJson(res, 200, {available});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function createCalendarRoute() {
    return async (req: Request, res: Response) => {
        const {from, to, quantity} = req.query;
        if (from === undefined || to === undefined) {
            return sendJson(res, 400, {error: "Missing required field 'from' or 'to'."});
        }
        if (typeof from !== 'string' || typeof to !== 'string' ||
            typeof quantity !== 'string' || !PARTY_SIZE.test(quantity)) {
            return sendError(res, new BadRequest("Invalid calendar query", "400"));
        }
        try {
            const availableDates = await getReservationController().checkAvailabilityFromTo(from, to, Number(quantity));
            sendJson(res, 200, {available: availableDates});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function getReservationsRoute() {
    return (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/json;charset=utf-8');
        res.status(200);
        getReservationController().get()
            .then(reservations => res.send({"reservations": reservations}))
            .catch(err => res.send(err));
    };
}
