import {Request, Response} from "express";
import {FloorPlanController} from "./floorPlan.ctrl";
import {getLayoutEventStore, getTableEventStore, getZoneEventStore} from "../bootstrap/service-injection";
import {sendError, sendJson} from "../http/response";

export function getFloorPlanController(
    zoneEvents = getZoneEventStore(),
    tableEvents = getTableEventStore(),
    layoutEvents = getLayoutEventStore()
) {
    return new FloorPlanController(zoneEvents, tableEvents, layoutEvents);
}

/** Reads the optional `?layoutId=` query parameter; empty or non-string values mean "no layout selected". */
export function layoutIdFromQuery(query: Request["query"]): string | undefined {
    const layoutId = query.layoutId;
    return typeof layoutId === "string" && layoutId.trim() !== "" ? layoutId : undefined;
}

/** Serves `GET /floorplan` with optional `?layoutId=`. */
export function getFloorPlanRoute() {
    return async (req: Request, res: Response) => {
        try {
            const floorplan = await getFloorPlanController().getFloorPlan(layoutIdFromQuery(req.query ?? {}));
            sendJson(res, 200, floorplan);
        } catch (error) {
            sendError(res, error);
        }
    };
}
