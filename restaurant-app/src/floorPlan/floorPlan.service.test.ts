import FloorPlanService from "./floorPlanService";
import ZoneService from "../zone/zone.service";
import {InMemoryZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";
import {LayoutNotFoundError} from "../error/errorHandling";
import {InMemoryLayoutEventStore} from "../layout/history/layout.event.repository";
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
        return {floorPlanService, layoutService, innen, terrasse, t1, t2};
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
});
