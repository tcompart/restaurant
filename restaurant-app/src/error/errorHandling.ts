import {Response} from 'express';
import {CompletionBlocker} from "../reservationTask/reservation.task.completion.policy";

class BaseError extends Error {
    constructor(message: string) {
        const trueProto = new.target.prototype;
        super(message);
        Object.setPrototypeOf(this, trueProto);
    }
}

export class UnexpectedError extends BaseError {
    constructor(message: string, stack: Error) {
        super(message);
        this.message = message;
        this.name = stack.name;
        this.error = stack;
    }

    name: string;
    message: string;
    error: Error;
}

export class BadRequest extends BaseError {
    constructor(message: string, name: string) {
        super(message);
        this.message = message;
        this.name = name;
    }

    message: string;
    name: string;
}

export class ForbiddenError extends BaseError {
    constructor() {
        super("Forbidden");
        this.message = "Forbidden";
        this.name = "403";
    }
}

export class TooManyReservationError extends BaseError {
    constructor() {
        super("Too many reservations");
        this.message = "Too many reservations";
        this.name = "409";
    }

    message: string;
    name: string;
}

export class TableNotAvailableError extends BaseError {
    constructor(message: string) {
        super(message);
        this.message = message;
        this.name = "409";
    }

    message: string;
    name: string;
}

export class ReservationTaskBlockedError extends Error {
    readonly blockedHints: CompletionBlocker[];

    constructor(blockedHints: CompletionBlocker[]) {
        super("Task cannot be completed due to blockers");
        this.name = "ReservationTaskBlockedError";
        this.blockedHints = blockedHints;
    }
}


export class ReservationNotFoundError extends BaseError {
    constructor(id: string) {
        super(`Reservation ${id} not found`);
        this.name = "ReservationNotFoundError";
    }
}

export class ReservationStatusChangeError extends BaseError {
    constructor(from: string, to: string) {
        super(`Reservation status cannot change from ${from} to ${to}`);
        this.name = "ReservationStatusChangeError";
    }
}

export class TableConcurrencyError extends BaseError {
    constructor(tableId: string) {
        super(`Table ${tableId} was changed concurrently, please retry`);
        this.name = "TableConcurrencyError";
    }
}

export class TableChangeBlockedError extends BaseError {
    constructor(message: string) {
        super(message);
        this.message = message;
        this.name = "TableChangeBlockedError";
    }

    message: string;
    name: string;
}

export class ZoneNotFoundError extends BaseError {
    constructor(zoneId: string) {
        super(`Zone ${zoneId} not found`);
        this.name = "ZoneNotFoundError";
    }
}

export class ZoneConcurrencyError extends BaseError {
    constructor(zoneId: string) {
        super(`Zone ${zoneId} was changed concurrently, please retry`);
        this.name = "ZoneConcurrencyError";
    }
}

export class ZoneChangeBlockedError extends BaseError {
    constructor(message: string) {
        super(message);
        this.message = message;
        this.name = "ZoneChangeBlockedError";
    }

    message: string;
    name: string;
}

export class LayoutNotFoundError extends BaseError {
    constructor(layoutId: string) {
        super(`Layout ${layoutId} not found`);
        this.name = "LayoutNotFoundError";
    }
}

export class LayoutConcurrencyError extends BaseError {
    constructor(layoutId: string) {
        super(`Layout ${layoutId} was changed concurrently, please retry`);
        this.name = "LayoutConcurrencyError";
    }
}

type ErrorResponse = [errorType: abstract new (...args: never[]) => Error, status: number, message: string];

const ERROR_RESPONSES: ReadonlyArray<ErrorResponse> = [
    [BadRequest, 400, 'Bad request.'],
    [ForbiddenError, 403, 'Forbidden.'],
    [ReservationNotFoundError, 404, 'Reservation not found.'],
    [ZoneNotFoundError, 404, 'Zone not found.'],
    [LayoutNotFoundError, 404, 'Layout not found.'],
    [TooManyReservationError, 409, 'Too many reservations. Conflict.'],
    [ReservationStatusChangeError, 409, 'Reservation status cannot be changed this way.'],
    [TableConcurrencyError, 409, 'Table was changed concurrently. Please retry.'],
    [TableChangeBlockedError, 409, 'Table change is blocked by future reservations.'],
    [ZoneConcurrencyError, 409, 'Zone was changed concurrently. Please retry.'],
    [LayoutConcurrencyError, 409, 'Layout was changed concurrently. Please retry.'],
    [ZoneChangeBlockedError, 409, 'Zone change is blocked by current floor plan state.']
];

export class ErrorHandling {
    private readonly _resp: Response;

    constructor(resp: Response) {
        this._resp = resp;
    }

    onRejected = (e: Error) => {
        console.error(`${e.name} was caught: `, e);
        const [, status, message] = ERROR_RESPONSES.find(([errorType]) => e instanceof errorType)
            ?? [Error, 500, 'Internal server error.'];
        this._resp.status(status);
        this._resp.send(message);
    };
}
