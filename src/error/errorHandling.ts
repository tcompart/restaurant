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


export class ErrorHandling {
    private readonly _resp: Response;

    constructor(resp: Response) {
        this._resp = resp;
    }

    onRejected = (e: Error) => {
        if (e instanceof BadRequest) {
            console.error("BadRequest was catched: ", e);
            this._resp.status(400);
            this._resp.send('Bad request.');
        } else if (e instanceof TooManyReservationError) {
            console.error("TooManyReservationError was catched: ", e);
            this._resp.status(409);
            this._resp.send('Too many reservations. Conflict.');
        } else if (e instanceof TableConcurrencyError) {
            this._resp.status(409);
            this._resp.send('Table was changed concurrently. Please retry.');
        } else if (e instanceof TableChangeBlockedError) {
            this._resp.status(409);
            this._resp.send('Table change is blocked by future reservations.');
        } else {
            this._resp.status(500);
            this._resp.send('Internal server error.');
        }
    };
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