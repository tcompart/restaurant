import {Response} from "express";
import {ErrorHandling} from "../error/errorHandling";

export function sendJson(res: Response, status: number, body: unknown) {
    res.setHeader('Content-Type', 'application/json;charset=utf-8');
    res.status(status);
    res.send(JSON.stringify(body));
}

export function sendError(res: Response, error: unknown) {
    new ErrorHandling(res).onRejected(error instanceof Error ? error : new Error(String(error)));
}

export class Link {
    constructor(readonly rel: string, readonly href: string) {
    }
}

export class ResponseBody {
    constructor(readonly links: Link[]) {
    }
}
