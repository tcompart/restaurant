import {Request, Response} from 'express';
import {getReservationRepository, getTableRepository} from "./reservation/service-injection";
import {BadRequest, ErrorHandling} from "./reservation/errorHandling";
import {ReservationController} from "./reservation/reservation.ctlr";

import {Default} from "./reservation/configuration";

export const configuration = new Default();

export function getReservationController(reservationRepo = getReservationRepository(), tableRepo = getTableRepository()) {
    return new ReservationController(reservationRepo, tableRepo, configuration);
}

export function createReservationRoute() {
    return async (req: Request, res: Response) => {
        try {
            await getReservationController().post(req.body);
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(201);
            res.send(JSON.stringify({
                "msg": "Reservation accepted."
            }));
        } catch (error) {
            return new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
        }
    };
}

export function createAvailabilityRoute() {
    return (req: Request, res: Response) => {
        const request = req.body ?? {};
        if (request.at) {
            return getReservationController().checkAvailability(request.at, request.quantity)
                .then(available => {
                    res.setHeader('Content-Type', 'application/json;charset=utf-8');
                    res.status(200);
                    res.send(JSON.stringify({available}));
                })
                .catch(new ErrorHandling(res).onRejected);
        } else if (request.at === undefined) {
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(400);
            res.send(JSON.stringify({error: "Missing required field 'at'."}));
        } else {
            res.setHeader('Content-Type', 'application/json;charset=utf-8');
            res.status(400);
            res.send(JSON.stringify({error: "Invalid request body."}));
        }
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
