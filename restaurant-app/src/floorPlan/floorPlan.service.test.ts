import FloorPlanService from "./floorPlanService";
import ZoneService from "../zone/zone.service";
import {InMemoryZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";
import {LayoutNotFoundError} from "../error/errorHandling";
import {InMemoryLayoutEventStore} from "../layout/history/layout.event.repository";
import {createTablePlacedEvent} from "../layout/history/layout.event";
import {LayoutViewService} from "../layout/history/layout.view.service";
import LayoutService from "../layout/layout.service";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import TableService from "../table/table.service";
import {TableDto} from "../table/table";

describe("FloorPlanService", () => {
    it("returns zones with empty tables/combinations and all existing tables as unplaced without layouts", async () => {
        const zoneStore = new InMemoryZoneEventStore();
        const tableStore = new InMemoryEventStore();
        const layoutStore = new InMemoryLayoutEventStore();
        const tableView = new TableViewService(tableStore);
        const tableService = new TableService(tableStore, tableView);
        const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        const floorPlanService = new FloorPlanService(
            new ZoneViewService(zoneStore), tableView, new LayoutViewService(layoutStore)
        );
        await tableService.createTable(new TableDto({name: "T1", shape: "square", minCapacity: 2, maxCapacity: 4}));
        const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

        const layout = await floorPlanService.getFloorPlan();

        expect(layout.zones).toEqual([{...zone, tables: [], combinations: []}]);
        expect(layout.unplacedTables).toHaveLength(1);
        expect(layout.unplacedTables[0].name).toBe("T1");
    });
});

describe("FloorPlan vertical slice (zones, tables, layouts, placements)", () => {
    const activeFrom = new Date("2020-01-01T00:00:00.000Z");

    async function setup() {
        const zoneStore = new InMemoryZoneEventStore();
        const tableStore = new InMemoryEventStore();
        const layoutStore = new InMemoryLayoutEventStore();
        const tableView = new TableViewService(tableStore);
        const zoneView = new ZoneViewService(zoneStore);
        const layoutView = new LayoutViewService(layoutStore);
        const tableService = new TableService(tableStore, tableView);
        const zoneService = new ZoneService(zoneStore, zoneView);
        const floorPlanService = new FloorPlanService(zoneView, tableView, layoutView);
        const layoutService = new LayoutService(layoutStore, layoutView, tableView, zoneView);
        const innen = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
        const terrasse = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");
        const t1 = await tableService.createTable(new TableDto({name: "T1", shape: "square", minCapacity: 2, maxCapacity: 4}));
        const t2 = await tableService.createTable(new TableDto({name: "T2", shape: "square", minCapacity: 2, maxCapacity: 4}));
        return {floorPlanService, layoutService, zoneService, tableService, layoutStore, innen, terrasse, t1, t2};
    }

    it("falls back to empty zone tables and all tables unplaced when no layout exists", async () => {
        const {floorPlanService, innen, t1, t2} = await setup();

        const floorPlan = await floorPlanService.getFloorPlan();

        expect(floorPlan.layoutId).toBeUndefined();
        expect(floorPlan.zones.find(zone => zone.id === innen.id)?.tables).toEqual([]);
        expect(floorPlan.unplacedTables.map(table => table.id).sort()).toEqual([t1.id, t2.id].sort());
    });

    it("shows placed tables in their zone, moves them across zones and removes them again", async () => {
        const {floorPlanService, layoutService, innen, terrasse, t1, t2} = await setup();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: true}, "staff-1");

        await layoutService.placeTable(layout.id, t1.id, {zoneId: innen.id, x: 100, y: 150, rotation: 0}, "Stellen", "staff-1");
        let floorPlan = await floorPlanService.getFloorPlan();
        expect(floorPlan).toMatchObject({layoutId: layout.id, layoutName: "Wochenende"});
        expect(floorPlan.zones.find(zone => zone.id === innen.id)?.tables)
            .toEqual([expect.objectContaining({tableId: t1.id, zoneId: innen.id, x: 100, y: 150, rotation: 0, name: "T1", width: 80, depth: 80, height: 75})]);
        expect(floorPlan.zones.find(zone => zone.id === terrasse.id)?.tables).toEqual([]);
        expect(floorPlan.unplacedTables.map(table => table.id)).toEqual([t2.id]);

        await layoutService.placeTable(layout.id, t1.id, {zoneId: terrasse.id, x: 20, y: 30, rotation: 90}, "Umstellen", "staff-1");
        floorPlan = await floorPlanService.getFloorPlan();
        expect(floorPlan.zones.find(zone => zone.id === innen.id)?.tables).toEqual([]);
        expect(floorPlan.zones.find(zone => zone.id === terrasse.id)?.tables)
            .toEqual([expect.objectContaining({tableId: t1.id, zoneId: terrasse.id, x: 20, y: 30, rotation: 90})]);
        expect(floorPlan.unplacedTables.map(table => table.id)).toEqual([t2.id]);

        await layoutService.unplaceTable(layout.id, t1.id, "Entfernen", "staff-1");
        floorPlan = await floorPlanService.getFloorPlan();
        expect(floorPlan.zones.every(zone => zone.tables.length === 0)).toBe(true);
        expect(floorPlan.unplacedTables.map(table => table.id).sort()).toEqual([t1.id, t2.id].sort());
    });

    it("switches placements when the effective layout changes from Wochenende to Silvester", async () => {
        const {floorPlanService: floorPlanService, layoutService, innen, terrasse, t1, t2} = await setup();
        const weekend = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: true}, "staff-1");
        const silvester = await layoutService.createLayout({
            name: "Silvester",
            isActive: true,
            activeFrom: new Date("2030-12-31T18:00:00.000Z"),
            activeUntil: new Date("2031-01-01T06:00:00.000Z")
        }, "staff-1");
        await layoutService.updatePlacements(weekend.id, {
            placements: [
                {tableId: t1.id, placement: {zoneId: innen.id, x: 100, y: 100, rotation: 0}},
                {tableId: t2.id, placement: {zoneId: innen.id, x: 300, y: 100, rotation: 0}}
            ],
            reason: "Wochenende"
        }, "staff-1");
        await layoutService.placeTable(silvester.id, t1.id, {zoneId: terrasse.id, x: 10, y: 10, rotation: 180}, "Silvester", "staff-1");

        const before = await floorPlanService.getFloorPlan(undefined, new Date("2030-12-30T12:00:00.000Z"));
        expect(before).toMatchObject({layoutId: weekend.id, layoutName: "Wochenende"});
        expect(before.zones.find(zone => zone.id === innen.id)?.tables).toHaveLength(2);
        expect(before.unplacedTables).toEqual([]);

        const during = await floorPlanService.getFloorPlan(undefined, new Date("2030-12-31T20:00:00.000Z"));
        expect(during).toMatchObject({layoutId: silvester.id, layoutName: "Silvester"});
        expect(during.zones.find(zone => zone.id === terrasse.id)?.tables)
            .toEqual([expect.objectContaining({tableId: t1.id, zoneId: terrasse.id, x: 10, y: 10, rotation: 180})]);
        expect(during.unplacedTables.map(table => table.id)).toEqual([t2.id]);

        const after = await floorPlanService.getFloorPlan(undefined, new Date("2031-01-01T06:00:00.000Z"));
        expect(after.layoutId).toBe(weekend.id);

        const explicit = await floorPlanService.getFloorPlan(silvester.id, new Date("2030-12-30T12:00:00.000Z"));
        expect(explicit.layoutId).toBe(silvester.id);
        await expect(floorPlanService.getFloorPlan("missing")).rejects.toThrow(LayoutNotFoundError);
    });

    it("fails when the layout references a table that does not exist", async () => {
        const {floorPlanService, layoutService, layoutStore, innen} = await setup();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: true}, "staff-1");
        await layoutStore.append([createTablePlacedEvent(layout.id, "staff-1", new Date(), {
            tableId: "ghost-table", zoneId: innen.id, x: 10, y: 10, rotation: 0
        }, "Import")]);

        await expect(floorPlanService.getFloorPlan()).rejects
            .toThrow("Layout " + layout.id + " references missing table ghost-table");
        await expect(floorPlanService.getFloorPlan(layout.id)).rejects
            .toThrow("Layout " + layout.id + " references missing table ghost-table");
    });

    it("reflects a renamed table for placed and unplaced tables", async () => {
        const {floorPlanService, layoutService, tableService, innen, t1, t2} = await setup();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: true}, "staff-1");
        await layoutService.placeTable(layout.id, t1.id, {zoneId: innen.id, x: 100, y: 150, rotation: 0}, "Stellen", "staff-1");

        await tableService.updateTable(t1.id, {name: "Stammtisch", isActive: true, reason: "Umbenennung"});
        await tableService.updateTable(t2.id, {name: "Fensterplatz", isActive: true, reason: "Umbenennung"});
        const floorPlan = await floorPlanService.getFloorPlan();

        expect(floorPlan.zones.find(zone => zone.id === innen.id)?.tables)
            .toEqual([expect.objectContaining({tableId: t1.id, name: "Stammtisch"})]);
        expect(floorPlan.unplacedTables).toEqual([expect.objectContaining({id: t2.id, name: "Fensterplatz"})]);
    });

    it("returns custom table dimensions for placed and unplaced tables", async () => {
        const {floorPlanService, layoutService, tableService, innen} = await setup();
        const round = await tableService.createTable(new TableDto({
            name: "Rund", shape: "round", minCapacity: 4, maxCapacity: 8, width: 110, depth: 110, height: 75
        }));
        const rectangle = await tableService.createTable(new TableDto({
            name: "Lang", shape: "rectangle", minCapacity: 6, maxCapacity: 10, width: 140, depth: 90, height: 78
        }));
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: true}, "staff-1");
        await layoutService.placeTable(layout.id, round.id, {zoneId: innen.id, x: 50, y: 50, rotation: 0}, "Stellen", "staff-1");

        const floorPlan = await floorPlanService.getFloorPlan();

        expect(floorPlan.zones.find(zone => zone.id === innen.id)?.tables).toEqual([
            expect.objectContaining({tableId: round.id, shape: "round", width: 110, depth: 110, height: 75})
        ]);
        expect(floorPlan.unplacedTables).toContainEqual(
            expect.objectContaining({id: rectangle.id, shape: "rectangle", width: 140, depth: 90, height: 78})
        );
    });

    it("keeps inactive zones and inactive placed and unplaced tables with isActive false", async () => {
        const {floorPlanService, layoutService, zoneService, tableService, innen, terrasse, t1, t2} = await setup();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: true}, "staff-1");
        await layoutService.placeTable(layout.id, t1.id, {zoneId: innen.id, x: 100, y: 150, rotation: 0}, "Stellen", "staff-1");

        await zoneService.updateZone(terrasse.id, {name: "Terrasse", width: 500, depth: 400, isActive: false, reason: "Winterpause"}, "staff-1");
        await tableService.updateTable(t1.id, {name: "T1", isActive: false, reason: "Reparatur"});
        await tableService.updateTable(t2.id, {name: "T2", isActive: false, reason: "Reparatur"});
        const floorPlan = await floorPlanService.getFloorPlan();

        expect(floorPlan.zones.find(zone => zone.id === terrasse.id)).toMatchObject({id: terrasse.id, isActive: false});
        expect(floorPlan.zones.find(zone => zone.id === innen.id)).toMatchObject({id: innen.id, isActive: true});
        expect(floorPlan.zones.find(zone => zone.id === innen.id)?.tables)
            .toEqual([expect.objectContaining({tableId: t1.id, isActive: false})]);
        expect(floorPlan.unplacedTables).toEqual([expect.objectContaining({id: t2.id, isActive: false})]);
    });
});
