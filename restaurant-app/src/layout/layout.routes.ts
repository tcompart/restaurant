import {Request, Response} from "express";
import {LayoutController} from "./layout.ctrl";
import {CreateLayoutCommand, UpdateLayoutCommand, UpdatePlacementsCommand} from "./layout.service";
import {getLayoutEventStore, getTableEventStore, getZoneEventStore} from "../bootstrap/service-injection";
import {authenticatedUserId} from "../auth/authenticate";
import {BadRequest} from "../error/errorHandling";
import {sendError, sendJson} from "../http/response";

export function getLayoutController(
    layoutEvents = getLayoutEventStore(),
    tableEvents = getTableEventStore(),
    zoneEvents = getZoneEventStore()
) {
    return new LayoutController(layoutEvents, tableEvents, zoneEvents);
}

type Body = Record<string, unknown>;

function isOptionalStringOrNull(value: unknown): boolean {
    return value === undefined || value === null || typeof value === "string";
}

function isOptionalBoolean(value: unknown): boolean {
    return value === undefined || typeof value === "boolean";
}

function isCreateLayoutBody(body: Body): body is Body & CreateLayoutCommand & { activeFrom: string } {
    return typeof body.name === "string"
        && typeof body.activeFrom === "string"
        && isOptionalStringOrNull(body.activeUntil)
        && isOptionalBoolean(body.isActive);
}

function isUpdateLayoutBody(body: Body): body is Body & UpdateLayoutCommand {
    return typeof body.name === "string"
        && typeof body.isActive === "boolean"
        && typeof body.reason === "string";
}

function isUpdatePlacementsBody(body: Body): body is Body & UpdatePlacementsCommand {
    return Array.isArray(body.placements)
        && typeof body.reason === "string";
}

export function getLayoutsRoute() {
    return async (_req: Request, res: Response) => {
        try {
            const layouts = await getLayoutController().getAllLayouts();
            sendJson(res, 200, {layouts});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function getLayoutByIdRoute() {
    return async (req: Request, res: Response) => {
        const {layoutId} = req.params;
        if (typeof layoutId !== "string") {
            return sendError(res, new BadRequest("Invalid layout request", "400"));
        }
        try {
            const layout = await getLayoutController().getLayoutById(layoutId);
            sendJson(res, 200, {layout});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function createLayoutRoute() {
    return async (req: Request, res: Response) => {
        const body = req.body ?? {};
        if (!isCreateLayoutBody(body)) {
            return sendError(res, new BadRequest("Invalid layout creation request", "400"));
        }
        const createdBy = authenticatedUserId(req);
        if (createdBy === undefined) {
            return sendJson(res, 401, {message: "Unauthorized"});
        }
        try {
            const layout = await getLayoutController().createLayout(body, createdBy);
            sendJson(res, 201, {layout});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function updateLayoutRoute() {
    return async (req: Request, res: Response) => {
        const {layoutId} = req.params;
        const body = req.body ?? {};
        if (typeof layoutId !== "string" || !isUpdateLayoutBody(body)) {
            return sendError(res, new BadRequest("Invalid layout update request", "400"));
        }
        const createdBy = authenticatedUserId(req);
        if (createdBy === undefined) {
            return sendJson(res, 401, {message: "Unauthorized"});
        }
        try {
            const layout = await getLayoutController().updateLayout(layoutId, body, createdBy);
            sendJson(res, 200, {layout});
        } catch (error) {
            sendError(res, error);
        }
    };
}

export function updatePlacementsRoute() {
    return async (req: Request, res: Response) => {
        const {layoutId} = req.params;
        const body = req.body ?? {};
        if (typeof layoutId !== "string" || !isUpdatePlacementsBody(body)) {
            return sendError(res, new BadRequest("Invalid layout placements request", "400"));
        }
        const createdBy = authenticatedUserId(req);
        if (createdBy === undefined) {
            return sendJson(res, 401, {message: "Unauthorized"});
        }
        try {
            const layout = await getLayoutController().updatePlacements(layoutId, body, createdBy);
            sendJson(res, 200, {layout});
        } catch (error) {
            sendError(res, error);
        }
    };
}
