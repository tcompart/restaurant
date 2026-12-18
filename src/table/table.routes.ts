import {Request, Response} from "express";
import {TableController} from "./table.ctrl";
import {getConfiguration, getReservationRepository, getTableEventStore} from "../bootstrap/service-injection";
import {BadRequest} from "../error/errorHandling";
import {sendError, sendJson} from "../http/response";

export function getTableController(
    tableEvents = getTableEventStore(),
    reservationRepo = getReservationRepository()
) {
    return new TableController(tableEvents, reservationRepo, getConfiguration().seatingDuration);
}

export function getTablesRoute() {
    return async (_req: Request, res: Response) => {
        try {
            const tables = await getTableController().getAllTables();
            sendJson(res, 200, {tables});
        } catch (error) {
            sendError(res, error);
        }
    };
}

function isValidTableChange(body: Record<string, unknown>): boolean {
    const {name, isActive, reason, tableStatus, communityTable} = body;
    return typeof name === "string"
        && typeof isActive === "boolean"
        && typeof reason === "string"
        && (tableStatus === undefined || typeof tableStatus === "string")
        && (communityTable === undefined || typeof communityTable === "boolean");
}

export function changeTableStatusRoute() {
    return async (req: Request, res: Response) => {
        const {tableId} = req.params;
        const body = req.body ?? {};
        if (typeof tableId !== "string" || !isValidTableChange(body)) {
            return sendError(res, new BadRequest("Invalid table status update request", "400"));
        }
        const {name, isActive, reason, tableStatus, communityTable} = body;
        try {
            const table = await getTableController().changeTableStatus({tableId, name, isActive, reason, tableStatus, communityTable});
            sendJson(res, 200, {table});
        } catch (error) {
            sendError(res, error);
        }
    };
}
