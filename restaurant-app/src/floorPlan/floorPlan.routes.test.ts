import {Request} from "express";
import {getFloorPlanRoute, layoutIdFromQuery} from "./floorPlan.routes";
import {FloorPlanController} from "./floorPlan.ctrl";
import * as services from "../bootstrap/service-injection";
import {InMemoryZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";
import ZoneService from "../zone/zone.service";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import TableService from "../table/table.service";
import {TableDto} from "../table/table";
import {InMemoryLayoutEventStore} from "../layout/history/layout.event.repository";
import {LayoutViewService} from "../layout/history/layout.view.service";
import LayoutService from "../layout/layout.service";
import {createTablePlacedEvent} from "../layout/history/layout.event";
import FloorPlanService from "./floorPlanService";
import {createQueryRequest, createResponse, sentJson} from "../http/http.test.fixture";

describe("floorPlan routes", () => {
    let zoneStore: InMemoryZoneEventStore;
    let tableStore: InMemoryEventStore;
    let layoutStore: InMemoryLayoutEventStore;

    beforeEach(() => {
        zoneStore = new InMemoryZoneEventStore();
        tableStore = new InMemoryEventStore();
        layoutStore = new InMemoryLayoutEventStore();
        jest.spyOn(services, "getZoneEventStore").mockReturnValue(zoneStore);
        jest.spyOn(services, "getTableEventStore").mockReturnValue(tableStore);
        jest.spyOn(services, "getLayoutEventStore").mockReturnValue(layoutStore);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    async function seed() {
        const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        const tableView = new TableViewService(tableStore);
        const tableService = new TableService(tableStore, tableView);
        const zoneView = new ZoneViewService(zoneStore);
        const layoutService = new LayoutService(layoutStore, new LayoutViewService(layoutStore), tableView, zoneView);
        const innen = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
        const terrasse = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");
        const t1 = await tableService.createTable(new TableDto({name: "T1", shape: "square", minCapacity: 2, maxCapacity: 4}));
        const weekend = await layoutService.createLayout({name: "Wochenende", isActive: true, activeFrom: new Date("2020-01-01T00:00:00.000Z")}, "staff-1");
        const silvester = await layoutService.createLayout({
            name: "Silvester",
            activeFrom: new Date("2030-12-31T18:00:00.000Z"),
            activeUntil: new Date("2031-01-01T06:00:00.000Z")
        }, "staff-1");
        await layoutService.placeTable(weekend.id, t1.id, {zoneId: innen.id, x: 100, y: 100, rotation: 0}, "Stellen", "staff-1");
        await layoutService.placeTable(silvester.id, t1.id, {zoneId: terrasse.id, x: 10, y: 10, rotation: 90}, "Stellen", "staff-1");
        return {innen, terrasse, t1, weekend, silvester};
    }

    test("returns the floor plan of the effective layout", async () => {
        const {innen, t1, weekend} = await seed();
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({}), res);

        expect(res.status).toHaveBeenCalledWith(200);
        const body = sentJson(res);
        expect(body).toMatchObject({layoutId: weekend.id, layoutName: "Wochenende"});
        expect(body.zones.find((zone: { id: string }) => zone.id === innen.id).tables)
            .toEqual([expect.objectContaining({tableId: t1.id, zoneId: innen.id, x: 100, y: 100, rotation: 0, name: "T1", shape: "square", width: 80, depth: 80, height: 75})]);
        expect(body.unplacedTables).toEqual([]);
    });

    test("returns the floor plan of the layout selected via ?layoutId=", async () => {
        const {terrasse, t1, silvester} = await seed();
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({layoutId: silvester.id}), res);

        expect(res.status).toHaveBeenCalledWith(200);
        const body = sentJson(res);
        expect(body).toMatchObject({layoutId: silvester.id, layoutName: "Silvester"});
        expect(body.zones.find((zone: { id: string }) => zone.id === terrasse.id).tables)
            .toEqual([expect.objectContaining({tableId: t1.id, zoneId: terrasse.id, x: 10, y: 10, rotation: 90})]);
    });

    test("treats an empty layoutId as not given", async () => {
        const {weekend} = await seed();
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({layoutId: "  "}), res);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(sentJson(res).layoutId).toBe(weekend.id);
    });

    test("responds with 404 for an unknown layoutId", async () => {
        await seed();
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({layoutId: "missing"}), res);

        expect(res.status).toHaveBeenCalledWith(404);
    });

    test("returns zones without tables and all tables unplaced when no layout exists", async () => {
        const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({}), res);

        expect(res.status).toHaveBeenCalledWith(200);
        const body = sentJson(res);
        expect(body.layoutId).toBeUndefined();
        expect(body.zones).toHaveLength(1);
        expect(body.zones[0].tables).toEqual([]);
    });

    test("responds with 500 when the layout references a missing table", async () => {
        const {innen, weekend} = await seed();
        await layoutStore.append([createTablePlacedEvent(weekend.id, "staff-1", new Date(), {
            tableId: "ghost-table", zoneId: innen.id, x: 10, y: 10, rotation: 0
        }, "Import")]);
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({}), res);

        expect(res.status).toHaveBeenCalledWith(500);
    });

    test("responds with 500 when the service throws an unexpected error", async () => {
        jest.spyOn(FloorPlanService.prototype, "getFloorPlan").mockRejectedValueOnce(new Error("unexpected"));
        const res = createResponse();

        await getFloorPlanRoute()(createQueryRequest({}), res);

        expect(res.status).toHaveBeenCalledWith(500);
    });

    describe("layoutIdFromQuery", () => {
        test.each([
            [{layoutId: "layout-1"}, "layout-1"],
            [{layoutId: ""}, undefined],
            [{layoutId: "   "}, undefined],
            [{layoutId: ["a", "b"]}, undefined],
            [{}, undefined]
        ])("maps %o to %p", (query, expected) => {
            expect(layoutIdFromQuery(query as Request["query"])).toBe(expected);
        });
    });

    test("controller passes layoutId to the floorPlanService", async () => {
        const {silvester} = await seed();
        const controller = new FloorPlanController(zoneStore, tableStore, layoutStore);

        await expect(controller.getFloorPlan(silvester.id)).resolves.toMatchObject({layoutId: silvester.id});
        await expect(controller.getFloorPlan()).resolves.toHaveProperty("zones");
    });
});
