import {Request, Response} from "express";
import {ZoneController} from "./zone.ctrl";
import {getZoneEventStore} from "../bootstrap/service-injection";
import {authenticatedUserId} from "../auth/authenticate";
import {BadRequest} from "../error/errorHandling";
import {sendError, sendJson} from "../http/response";

export function getZoneController(
    zoneEvents = getZoneEventStore()
) {
    return new ZoneController(zoneEvents);
}

function isCreateZoneBody(body: Record<string, unknown>): body is { name: string; width: number; depth: number } {
    return typeof body.name === "string"
        && typeof body.width === "number"
        && typeof body.depth === "number";
}

function isUpdateZoneBody(body: Record<string, unknown>): body is {
    name: string;
    width: number;
    depth: number;
    isActive: boolean;
    reason: string;
} {
    return typeof body.name === "string"
        && typeof body.width === "number"
        && typeof body.depth === "number"
        && typeof body.isActive === "boolean"
        && typeof body.reason === "string";
}

export function getZonesRoute() {
    return async (_req: Request, res: Response) => {
        try {
            const zones = await getZoneController().getAllZones();
            sendJson(res, 200, {zones});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function createZoneRoute() {
    return async (req: Request, res: Response) => {
        const body = req.body ?? {};
        if (!isCreateZoneBody(body)) {
            return sendError(res, new BadRequest("Invalid zone creation request", "400"));
        }
        try {
            const createdBy = authenticatedUserId(req);
            if (createdBy === undefined) {
                return sendJson(res, 401, {message: "Unauthorized"});
            }
            const zone = await getZoneController().createZone(body, createdBy);
            sendJson(res, 201, {zone});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function updateZoneRoute() {
    return async (req: Request, res: Response) => {
        const {zoneId} = req.params;
        const body = req.body ?? {};
        if (typeof zoneId !== "string" || !isUpdateZoneBody(body)) {
            return sendError(res, new BadRequest("Invalid zone update request", "400"));
        }
        try {
            const createdBy = authenticatedUserId(req);
            if (createdBy === undefined) {
                return sendJson(res, 401, {message: "Unauthorized"});
            }
            const zone = await getZoneController().updateZone(zoneId, body, createdBy);
            sendJson(res, 200, {zone});
        } catch (error) {
            sendError(res, error);
        }
    };
}
