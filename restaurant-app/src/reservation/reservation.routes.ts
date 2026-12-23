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
import {reservationScope, ReservationScope} from "../auth/authenticate";
import {AuthenticatedUser} from "../auth/user";

const PARTY_SIZE = /^\d+$/;

export function getReservationController(
    scope?: ReservationScope,
    reservationRepo = getReservationRepository(),
    tableEvents = getTableEventStore(),
    taskRepo = getReservationTaskRepository()
) : ReservationController {
    return new ReservationController(reservationRepo, new TableViewService(tableEvents), getConfiguration(), taskRepo, scope);
}

function authenticatedRoute(handler: (req: Request, res: Response, user: AuthenticatedUser) => Promise<void>) {
    return async (req: Request, res: Response) => {
        if (!req.user) return sendJson(res, 401, {message: "Unauthorized"});
        await handler(req, res, req.user);
    };
}

export function createReservationRoute() {
    return authenticatedRoute(async (req: Request, res: Response, user: AuthenticatedUser) => {
        try {
            const scope = reservationScope(user);
            const {id, status} = await getReservationController(scope).post({...req.body, userId: user.id});
            sendJson(res, 201, {msg: "Reservation accepted.", id, status});
        } catch (error) {
            sendError(res, error);
        }
    });
}

export function getReservationRoute() {
    return authenticatedRoute(async (req: Request, res: Response, user: AuthenticatedUser) => {
        const {id} = req.params;
        if (typeof id !== "string") {
            return sendError(res, new BadRequest("Invalid reservation request", "400"));
        }
        try {
            const scope = reservationScope(user);
            const reservation = await getReservationController(scope).getById(id);
            sendJson(res, 200, {reservation});
        } catch (error) {
            sendError(res, error);
        }
    });
}

export function changeReservationStatusRoute() {
    return authenticatedRoute(async (req: Request, res: Response, user: AuthenticatedUser) => {
        const {id} = req.params;
        const {status} = req.body ?? {};
        if (typeof id !== "string" || typeof status !== "string") {
            return sendError(res, new BadRequest("Invalid reservation status request", "400"));
        }
        try {
            const scope = reservationScope(user);
            const reservation = await getReservationController(scope).changeStatus(id, status);
            sendJson(res, 200, {reservation});
        } catch (error) {
            sendError(res, error);
        }
    });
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
    return authenticatedRoute(async (_req: Request, res: Response, user: AuthenticatedUser) => {
        try {
            const reservations = await getReservationController(reservationScope(user)).get();
            sendJson(res, 200, {reservations});
        } catch (error) {
            sendError(res, error);
        }
    });
}
