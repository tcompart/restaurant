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

    private readonly _rel: string;
    private readonly _href: URL;

    constructor(rel: string, href: URL) {
        this._rel = rel;
        this._href = href;
    }

    get() {
        return {
            "rel": this._rel,
            "href": this._href
        }
    }
}

export class ResponseBody {

    private readonly _links: Link[];

    constructor(links: Link[]) {
        this._links = links;
    }

    get() {
        return {
          "links": this._links
        }
    }

}
