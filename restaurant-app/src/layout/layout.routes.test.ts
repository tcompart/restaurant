import {Request} from "express";
import {
    createLayoutRoute,
    getLayoutByIdRoute,
    getLayoutsRoute,
    updateLayoutRoute,
    updatePlacementsRoute
} from "./layout.routes";
import * as services from "../bootstrap/service-injection";
import {InMemoryLayoutEventStore} from "./history/layout.event.repository";
import {LayoutViewService} from "./history/layout.view.service";
import LayoutService from "./layout.service";
import {InMemoryZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";
import ZoneService from "../zone/zone.service";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import TableService from "../table/table.service";
import {TableDto} from "../table/table";
import {LayoutConcurrencyError} from "../error/errorHandling";
import {createResponse, sentJson} from "../http/http.test.fixture";

type RequestParts = { params?: Record<string, unknown>; body?: unknown; user?: { id: string } };

function createRequest(parts: RequestParts = {}): Request {
    return {params: {}, user: {id: "staff-1"}, ...parts} as unknown as Request;
}

describe("layout routes", () => {
    let layoutStore: InMemoryLayoutEventStore;
    let zoneStore: InMemoryZoneEventStore;
    let tableStore: InMemoryEventStore;
    let layoutService: LayoutService;

    beforeEach(() => {
        layoutStore = new InMemoryLayoutEventStore();
        zoneStore = new InMemoryZoneEventStore();
        tableStore = new InMemoryEventStore();
        layoutService = new LayoutService(layoutStore, new LayoutViewService(layoutStore));
        jest.spyOn(services, "getLayoutEventStore").mockReturnValue(layoutStore);
        jest.spyOn(services, "getZoneEventStore").mockReturnValue(zoneStore);
        jest.spyOn(services, "getTableEventStore").mockReturnValue(tableStore);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const activeFrom = "2030-01-04T00:00:00.000Z";
    const activeUntil = "2030-01-06T00:00:00.000Z";

    async function createLayout(name = "Wochenende") {
        return layoutService.createLayout({name, activeFrom, activeUntil, isActive: true}, "staff-1");
    }

    describe("GET /layouts", () => {
        test("returns all layouts", async () => {
            const weekend = await createLayout();
            const silvester = await createLayout("Silvester");
            const res = createResponse();

            await getLayoutsRoute()(createRequest(), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res).layouts.map((layout: { id: string }) => layout.id)).toEqual([weekend.id, silvester.id]);
        });

        test("returns an empty list when no layouts exist", async () => {
            const res = createResponse();

            await getLayoutsRoute()(createRequest(), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res)).toEqual({layouts: []});
        });
    });

    describe("GET /layouts/:layoutId", () => {
        test("returns the layout", async () => {
            const layout = await createLayout();
            const res = createResponse();

            await getLayoutByIdRoute()(createRequest({params: {layoutId: layout.id}}), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res)).toEqual({
                layout: {
                    id: layout.id,
                    name: "Wochenende",
                    isActive: true,
                    activeFrom,
                    activeUntil,
                    placements: []
                }
            });
        });

        test("responds with 404 for an unknown layout", async () => {
            const res = createResponse();

            await getLayoutByIdRoute()(createRequest({params: {layoutId: "missing"}}), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        test("responds with 400 when layoutId is not a string", async () => {
            const res = createResponse();

            await getLayoutByIdRoute()(createRequest({params: {}}), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });
    });

    describe("POST /layouts", () => {
        test("creates a layout and records the authenticated user as actor", async () => {
            const res = createResponse();

            await createLayoutRoute()(createRequest({
                body: {name: "Wochenende", activeFrom, activeUntil},
                user: {id: "staff-7"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(201);
            const {layout} = sentJson(res);
            expect(layout).toMatchObject({name: "Wochenende", isActive: false, activeFrom, activeUntil, placements: []});
            expect(sentJson(res)).toEqual({layout});
            const events = await layoutStore.getEventsById(layout.id);
            expect(events[0]).toMatchObject({eventType: "LAYOUT_CREATED", createdBy: "staff-7"});
        });

        test("creates a layout without activeUntil and with isActive false", async () => {
            const res = createResponse();

            await createLayoutRoute()(createRequest({
                body: {name: "Silvester", activeFrom, activeUntil: null, isActive: false},
                user: {id: "staff-7"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(201);
            const {layout} = sentJson(res);
            expect(layout).toMatchObject({name: "Silvester", isActive: false});
            expect(layout.activeUntil).toBeUndefined();
            expect((await layoutStore.getEventsById(layout.id))[0].createdBy).toBe("staff-7");
        });


        test.each([
            undefined,
            {id: ""},
            {id: "   "}
        ])("responds with 401 when the authenticated user id is %o", async user => {
            const res = createResponse();

            await createLayoutRoute()(createRequest({
                body: {name: "Wochenende", activeFrom, activeUntil}, user}), res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(sentJson(res)).toEqual({message: "Unauthorized"});
            expect(await layoutStore.getEvents()).toEqual([]);
        });

        test.each([
            undefined,
            {},
            {name: "Wochenende"},
            {name: 5, activeFrom},
            {name: "Wochenende", activeFrom: 5},
            {name: "Wochenende", activeFrom, activeUntil: 5},
            {name: "Wochenende", activeFrom, isActive: "yes"}
        ])("responds with 400 for invalid body %o", async body => {
            const res = createResponse();

            await createLayoutRoute()(createRequest({body}), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(await layoutStore.getEvents()).toEqual([]);
        });

        test.each([
            {name: "   ", activeFrom},
            {name: "Wochenende", activeFrom: "not-a-date"},
            {name: "Wochenende", activeFrom, activeUntil: "2030-01-01T00:00:00.000Z"}
        ])("responds with 400 when the service rejects %o", async body => {
            const res = createResponse();

            await createLayoutRoute()(createRequest({body}), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });
    });

    describe("PATCH /layouts/:layoutId", () => {
        test("updates a layout and records the authenticated user as actor", async () => {
            const layout = await createLayout();
            const res = createResponse();

            await updateLayoutRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {name: "Silvester", isActive: false, reason: "Umbau"},
                user: {id: "staff-8"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res).layout).toMatchObject({id: layout.id, name: "Silvester", isActive: false});
            expect(Object.keys(sentJson(res))).toEqual(["layout"]);
            const events = await layoutStore.getEventsById(layout.id);
            expect(events.map(event => event.eventType)).toEqual(["LAYOUT_CREATED", "LAYOUT_RENAMED", "LAYOUT_DEACTIVATED"]);
            expect(events.slice(1).every(event => event.createdBy === "staff-8" && event.reason === "Umbau")).toBe(true);
        });


        test.each([
            undefined,
            {id: ""},
            {id: "   "}
        ])("responds with 401 when the authenticated user id is %o", async user => {
            const res = createResponse();

            await updateLayoutRoute()(createRequest({
                params: {layoutId: "layout-1"},
                body: {name: "Silvester", isActive: false, reason: "Umbau"}, user}), res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(sentJson(res)).toEqual({message: "Unauthorized"});
            expect(await layoutStore.getEvents()).toEqual([]);
        });

        test.each([
            {params: {}, body: {name: "Silvester", isActive: false, reason: "Umbau"}},
            {params: {layoutId: "layout-1"}, body: undefined},
            {params: {layoutId: "layout-1"}, body: {name: "Silvester", isActive: false}},
            {params: {layoutId: "layout-1"}, body: {name: "Silvester", isActive: "false", reason: "Umbau"}}
        ])("responds with 400 for invalid request %o", async parts => {
            const res = createResponse();

            await updateLayoutRoute()(createRequest(parts), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test("responds with 400 for an empty reason", async () => {
            const layout = await createLayout();
            const res = createResponse();

            await updateLayoutRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {name: "Silvester", isActive: true, reason: "  "}
            }), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test("responds with 404 for an unknown layout", async () => {
            const res = createResponse();

            await updateLayoutRoute()(createRequest({
                params: {layoutId: "missing"},
                body: {name: "Silvester", isActive: true, reason: "Umbau"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        test("responds with 409 on a concurrent change", async () => {
            const layout = await createLayout();
            jest.spyOn(layoutStore, "append").mockRejectedValueOnce(new LayoutConcurrencyError(layout.id));
            const res = createResponse();

            await updateLayoutRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {name: "Silvester", isActive: true, reason: "Umbau"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(409);
        });
    });

    describe("PATCH /layouts/:layoutId/placements", () => {
        async function seedTargets() {
            const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
            const tableService = new TableService(tableStore, new TableViewService(tableStore));
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
            const table = await tableService.createTable(new TableDto({name: "T1", shape: "square", minCapacity: 2, maxCapacity: 4}));
            return {zone, table};
        }

        test("places, moves and removes tables and records the authenticated user as actor", async () => {
            const {zone, table} = await seedTargets();
            const layout = await createLayout();
            const res = createResponse();

            await updatePlacementsRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {placements: [{tableId: table.id, placement: {zoneId: zone.id, x: 100, y: 150, rotation: 90}}], reason: "Stellen"},
                user: {id: "staff-9"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res).layout.placements)
                .toEqual([{tableId: table.id, zoneId: zone.id, x: 100, y: 150, rotation: 90}]);
            expect(Object.keys(sentJson(res))).toEqual(["layout"]);
            const events = await layoutStore.getEventsById(layout.id);
            expect(events[1]).toMatchObject({eventType: "TABLE_PLACED", createdBy: "staff-9", reason: "Stellen"});

            const removeRes = createResponse();
            await updatePlacementsRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {placements: [{tableId: table.id, placement: null}], reason: "Entfernen"},
                user: {id: "staff-9"}
            }), removeRes);

            expect(removeRes.status).toHaveBeenCalledWith(200);
            expect(sentJson(removeRes).layout.placements).toEqual([]);
            expect((await layoutStore.getEventsById(layout.id))[2]).toMatchObject({eventType: "TABLE_UNPLACED", createdBy: "staff-9"});
        });


        test.each([
            undefined,
            {id: ""},
            {id: "   "}
        ])("responds with 401 when the authenticated user id is %o", async user => {
            const res = createResponse();

            await updatePlacementsRoute()(createRequest({
                params: {layoutId: "layout-1"},
                body: {placements: [{tableId: "table-1", placement: null}], reason: "Entfernen"}, user}), res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(sentJson(res)).toEqual({message: "Unauthorized"});
            expect(await layoutStore.getEvents()).toEqual([]);
        });

        test.each([
            {params: {}, body: {placements: [], reason: "Test"}},
            {params: {layoutId: "layout-1"}, body: undefined},
            {params: {layoutId: "layout-1"}, body: {reason: "Test"}},
            {params: {layoutId: "layout-1"}, body: {placements: {}, reason: "Test"}},
            {params: {layoutId: "layout-1"}, body: {placements: []}}
        ])("responds with 400 for invalid request %o", async parts => {
            const res = createResponse();

            await updatePlacementsRoute()(createRequest(parts), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test.each([
            {placements: [], reason: "Test"},
            {placements: [{tableId: "t", placement: {zoneId: "z", x: -1, y: 0, rotation: 0}}], reason: "Test"},
            {placements: [{tableId: "t", placement: {zoneId: "z", x: 0, y: 0, rotation: 45}}], reason: "Test"},
            {placements: [{tableId: "t", placement: null}, {tableId: "t", placement: null}], reason: "Test"},
            {placements: [{tableId: "t", placement: null}], reason: " "},
            {placements: [{tableId: 123, placement: null}], reason: "Test"},
            {placements: [{tableId: "t", placement: {zoneId: 123, x: 0, y: 0, rotation: 0}}], reason: "Test"}
        ])("responds with 400 when the service rejects %o", async body => {
            const layout = await createLayout();
            const res = createResponse();

            await updatePlacementsRoute()(createRequest({params: {layoutId: layout.id}, body}), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test("responds with 400 for unknown tables or zones", async () => {
            const {zone, table} = await seedTargets();
            const layout = await createLayout();
            const unknownTable = createResponse();
            const unknownZone = createResponse();

            await updatePlacementsRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {placements: [{tableId: "missing-table", placement: {zoneId: zone.id, x: 0, y: 0, rotation: 0}}], reason: "Test"}
            }), unknownTable);
            await updatePlacementsRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {placements: [{tableId: table.id, placement: {zoneId: "missing-zone", x: 0, y: 0, rotation: 0}}], reason: "Test"}
            }), unknownZone);

            expect(unknownTable.status).toHaveBeenCalledWith(400);
            expect(unknownZone.status).toHaveBeenCalledWith(400);
            expect(await layoutStore.getEventsById(layout.id)).toHaveLength(1);
        });

        test("responds with 404 for an unknown layout", async () => {
            const {zone, table} = await seedTargets();
            const res = createResponse();

            await updatePlacementsRoute()(createRequest({
                params: {layoutId: "missing"},
                body: {placements: [{tableId: table.id, placement: {zoneId: zone.id, x: 0, y: 0, rotation: 0}}], reason: "Test"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        test("responds with 409 on a concurrent change", async () => {
            const {zone, table} = await seedTargets();
            const layout = await createLayout();
            jest.spyOn(layoutStore, "append").mockRejectedValueOnce(new LayoutConcurrencyError(layout.id));
            const res = createResponse();

            await updatePlacementsRoute()(createRequest({
                params: {layoutId: layout.id},
                body: {placements: [{tableId: table.id, placement: {zoneId: zone.id, x: 0, y: 0, rotation: 0}}], reason: "Test"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(409);
        });

        test("accepts a repeated placement without exposing a stream version", async () => {
            const {zone, table} = await seedTargets();
            const layout = await createLayout();
            const body = {
                placements: [{tableId: table.id, placement: {zoneId: zone.id, x: 10, y: 20, rotation: 0}}],
                reason: "Stellen"
            };
            const first = createResponse();
            await updatePlacementsRoute()(createRequest({params: {layoutId: layout.id}, body}), first);
            expect(first.status).toHaveBeenCalledWith(200);
            expect(Object.keys(sentJson(first))).toEqual(["layout"]);
            const repeated = createResponse();
            await updatePlacementsRoute()(createRequest({params: {layoutId: layout.id}, body}), repeated);
            expect(repeated.status).toHaveBeenCalledWith(200);
            expect(await layoutStore.getEventsById(layout.id)).toHaveLength(2);
        });
    });
});
