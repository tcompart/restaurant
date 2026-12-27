import LayoutService from "./layout.service";
import {InMemoryLayoutEventStore} from "./history/layout.event.repository";
import {LayoutViewService} from "./history/layout.view.service";
import {BadRequest, LayoutConcurrencyError, LayoutNotFoundError} from "../error/errorHandling";
import {InMemoryZoneEventStore} from "../zone/history/zone.event.repository";
import {ZoneViewService} from "../zone/history/zone.view.service";
import ZoneService from "../zone/zone.service";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import TableService from "../table/table.service";
import {TableDto} from "../table/table";

describe("LayoutService", () => {
    const activeFrom = new Date("2030-01-04T00:00:00.000Z");
    const activeUntil = new Date("2030-01-06T00:00:00.000Z");

    function createService() {
        const layoutStore = new InMemoryLayoutEventStore();
        const layoutService = new LayoutService(layoutStore, new LayoutViewService(layoutStore));
        return {layoutStore, layoutService};
    }

    it("creates an inactive layout and records LAYOUT_CREATED with actor", async () => {
        const {layoutStore, layoutService} = createService();

        const created = await layoutService.createLayout({
            name: "  Wochenende ",
            activeFrom,
            activeUntil
        }, "staff-1");

        expect(created).toEqual({id: created.id, name: "Wochenende", isActive: false, activeFrom, activeUntil, placements: []});
        const events = await layoutStore.getEventsById(created.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            eventType: "LAYOUT_CREATED",
            createdBy: "staff-1",
            version: 1,
            payload: {layoutId: created.id, name: "Wochenende", isActive: false, activeFrom, activeUntil}
        });
    });

    it("creates a layout without activeUntil and with explicit isActive false", async () => {
        const {layoutService} = createService();

        const created = await layoutService.createLayout({name: "Silvester", activeFrom, isActive: false}, "staff-1");

        expect(created).toEqual({id: created.id, name: "Silvester", isActive: false, activeFrom, placements: []});
        expect("activeUntil" in created).toBe(false);
    });

    it("accepts ISO date strings and stores them as Date objects", async () => {
        const {layoutService} = createService();

        const created = await layoutService.createLayout({
            name: "Silvester",
            activeFrom: activeFrom.toISOString(),
            activeUntil: activeUntil.toISOString()
        }, "staff-1");

        expect(created.activeFrom).toBeInstanceOf(Date);
        expect(created.activeFrom).toEqual(activeFrom);
        expect(created.activeUntil).toBeInstanceOf(Date);
        expect(created.activeUntil).toEqual(activeUntil);
    });

    it("allows duplicate layout names like ZoneService does for zones", async () => {
        const {layoutService} = createService();

        await layoutService.createLayout({name: "Wochenende", activeFrom}, "staff-1");
        await layoutService.createLayout({name: "Wochenende", activeFrom}, "staff-1");

        expect(await layoutService.getAllLayouts()).toHaveLength(2);
    });

    it.each([
        {name: "   ", activeFrom},
        {name: "x".repeat(256), activeFrom},
        {name: "Wochenende", activeFrom: "not-a-date"},
        {name: "Wochenende", activeFrom: undefined as unknown as Date},
        {name: "Wochenende", activeFrom, activeUntil: "not-a-date"},
        {name: "Wochenende", activeFrom, activeUntil: activeFrom},
        {name: "Wochenende", activeFrom, activeUntil: new Date("2030-01-03T00:00:00.000Z")},
        {name: "Wochenende", activeFrom, isActive: "yes" as unknown as boolean}
    ])("rejects invalid layout creation input %o", async input => {
        const {layoutStore, layoutService} = createService();

        await expect(layoutService.createLayout(input, "staff-1")).rejects.toThrow(BadRequest);
        expect(await layoutStore.getEvents()).toEqual([]);
    });

    it("records only changed aspects as events when updating a layout", async () => {
        const {layoutStore, layoutService} = createService();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, activeUntil, isActive: true}, "staff-1");

        const updated = await layoutService.updateLayout(layout.id, {
            name: "Silvester",
            isActive: false,
            reason: "Umbau"
        }, "staff-2");

        expect(updated).toEqual({id: layout.id, name: "Silvester", isActive: false, activeFrom, activeUntil, placements: []});
        const events = await layoutStore.getEventsById(layout.id);
        expect(events.map(e => e.eventType)).toEqual([
            "LAYOUT_CREATED",
            "LAYOUT_RENAMED",
            "LAYOUT_DEACTIVATED"
        ]);
        expect(events.slice(1).every(e => e.createdBy === "staff-2" && e.reason === "Umbau")).toBe(true);
    });

    it("records LAYOUT_ACTIVATED when reactivating a layout", async () => {
        const {layoutStore, layoutService} = createService();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom, isActive: false}, "staff-1");

        const updated = await layoutService.updateLayout(layout.id, {name: "Wochenende", isActive: true, reason: "Zurück"}, "staff-1");

        expect(updated.isActive).toBe(true);
        expect((await layoutStore.getEventsById(layout.id)).map(e => e.eventType))
            .toEqual(["LAYOUT_CREATED", "LAYOUT_ACTIVATED"]);
    });

    it("appends no events when update matches current state", async () => {
        const {layoutStore, layoutService} = createService();
        const layout = await layoutService.createLayout({name: "Terrasse", activeFrom}, "staff-1");

        await layoutService.updateLayout(layout.id, {
            name: " Terrasse ",
            isActive: false,
            reason: "Prüfung"
        }, "staff-1");

        expect(await layoutStore.getEventsById(layout.id)).toHaveLength(1);
    });

    it.each([
        {name: "Terrasse", isActive: false, reason: "   "},
        {name: "", isActive: false, reason: "Test"},
        {name: "Terrasse", isActive: undefined as unknown as boolean, reason: "Test"}
    ])("rejects invalid layout update input %o", async input => {
        const {layoutService} = createService();
        const layout = await layoutService.createLayout({name: "Terrasse", activeFrom}, "staff-1");

        await expect(layoutService.updateLayout(layout.id, input, "staff-1")).rejects.toThrow(BadRequest);
    });

    it("rejects update for unknown layout", async () => {
        const {layoutService} = createService();

        await expect(layoutService.updateLayout("non-existent", {
            name: "Terrasse",
            isActive: true,
            reason: "Test"
        }, "staff-1")).rejects.toThrow(LayoutNotFoundError);
    });

    it("throws LayoutConcurrencyError when expected version is stale", async () => {
        const {layoutStore, layoutService} = createService();
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom}, "staff-1");

        await expect(layoutStore.append([{
            eventType: "LAYOUT_DEACTIVATED",
            layoutId: layout.id,
            createdAt: new Date(),
            createdBy: "staff-1",
            occurredAt: new Date(),
            reason: "Test",
            payload: {isActive: false}
        }], 99)).rejects.toThrow(LayoutConcurrencyError);
    });

    it("lists layouts and gets a layout by id", async () => {
        const {layoutService} = createService();
        const weekend = await layoutService.createLayout({name: "Wochenende", activeFrom, activeUntil}, "staff-1");
        const silvester = await layoutService.createLayout({name: "Silvester", activeFrom}, "staff-1");

        expect(await layoutService.getAllLayouts()).toEqual([weekend, silvester]);
        expect(await layoutService.getLayoutById(silvester.id)).toEqual(silvester);
        await expect(layoutService.getLayoutById("missing")).rejects.toThrow(LayoutNotFoundError);
    });
});

describe("LayoutService placements", () => {
    const activeFrom = new Date("2020-01-01T00:00:00.000Z");

    async function setup(withViews = false) {
        const layoutStore = new InMemoryLayoutEventStore();
        const zoneStore = new InMemoryZoneEventStore();
        const tableStore = new InMemoryEventStore();
        const tableView = new TableViewService(tableStore);
        const tableService = new TableService(tableStore, tableView);
        const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        const layoutService = withViews
            ? new LayoutService(layoutStore, new LayoutViewService(layoutStore), tableView, new ZoneViewService(zoneStore))
            : new LayoutService(layoutStore, new LayoutViewService(layoutStore));
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom}, "staff-1");
        return {layoutStore, layoutService, layout, tableService, zoneService};
    }

    it("places a table and records TABLE_PLACED with actor and reason", async () => {
        const {layoutStore, layoutService, layout} = await setup();

        const updated = await layoutService.placeTable(
            layout.id, "table-1", {zoneId: "zone-1", x: 120, y: 200, rotation: 90}, "Stellen", "staff-2"
        );

        expect(updated.placements).toEqual([{tableId: "table-1", zoneId: "zone-1", x: 120, y: 200, rotation: 90}]);
        const events = await layoutStore.getEventsById(layout.id);
        expect(events).toHaveLength(2);
        expect(events[1]).toMatchObject({
            eventType: "TABLE_PLACED",
            createdBy: "staff-2",
            reason: "Stellen",
            version: 2,
            payload: {tableId: "table-1", zoneId: "zone-1", x: 120, y: 200, rotation: 90}
        });
    });

    it("moves a table to another zone by replacing its placement", async () => {
        const {layoutService, layout} = await setup();
        await layoutService.placeTable(layout.id, "table-1", {zoneId: "zone-1", x: 0, y: 0, rotation: 0}, "Stellen", "staff-1");

        const moved = await layoutService.placeTable(
            layout.id, "table-1", {zoneId: "zone-2", x: 50, y: 60, rotation: 180}, "Umstellen", "staff-1"
        );

        expect(moved.placements).toEqual([{tableId: "table-1", zoneId: "zone-2", x: 50, y: 60, rotation: 180}]);
    });

    it("unplaces a table and records TABLE_UNPLACED", async () => {
        const {layoutStore, layoutService, layout} = await setup();
        await layoutService.placeTable(layout.id, "table-1", {zoneId: "zone-1", x: 0, y: 0, rotation: 0}, "Stellen", "staff-1");

        const updated = await layoutService.unplaceTable(layout.id, "table-1", "Entfernen", "staff-1");

        expect(updated.placements).toEqual([]);
        expect((await layoutStore.getEventsById(layout.id)).map(e => e.eventType))
            .toEqual(["LAYOUT_CREATED", "TABLE_PLACED", "TABLE_UNPLACED"]);
    });

    it("updates several placements atomically in one batch", async () => {
        const {layoutStore, layoutService, layout} = await setup();
        await layoutService.placeTable(layout.id, "table-2", {zoneId: "zone-1", x: 0, y: 0, rotation: 0}, "Stellen", "staff-1");

        const updated = await layoutService.updatePlacements(layout.id, {
            placements: [
                {tableId: "table-1", placement: {zoneId: "zone-1", x: 100, y: 100, rotation: 0}},
                {tableId: "table-2", placement: null},
                {tableId: "table-3", placement: {zoneId: "zone-2", x: 10, y: 20, rotation: 270}}
            ],
            reason: "Umbau"
        }, "staff-2");

        expect(updated.placements).toEqual([
            {tableId: "table-1", zoneId: "zone-1", x: 100, y: 100, rotation: 0},
            {tableId: "table-3", zoneId: "zone-2", x: 10, y: 20, rotation: 270}
        ]);
        const events = await layoutStore.getEventsById(layout.id);
        expect(events.map(e => e.version)).toEqual([1, 2, 3, 4, 5]);
        expect(events.slice(2).every(e => e.createdBy === "staff-2" && e.reason === "Umbau")).toBe(true);
    });

    it("appends no events when placements do not change", async () => {
        const {layoutStore, layoutService, layout} = await setup();
        await layoutService.placeTable(layout.id, "table-1", {zoneId: "zone-1", x: 5, y: 5, rotation: 0}, "Stellen", "staff-1");

        await layoutService.placeTable(layout.id, "table-1", {zoneId: "zone-1", x: 5, y: 5, rotation: 0}, "Nochmal", "staff-1");
        await layoutService.unplaceTable(layout.id, "table-9", "Nicht platziert", "staff-1");

        expect(await layoutStore.getEventsById(layout.id)).toHaveLength(2);
    });

    it.each([
        {placements: [], reason: "Test"},
        {placements: [{tableId: " ", placement: {zoneId: "zone-1", x: 0, y: 0, rotation: 0}}], reason: "Test"},
        {placements: [{tableId: "table-1", placement: {zoneId: "", x: 0, y: 0, rotation: 0}}], reason: "Test"},
        {placements: [{tableId: "table-1", placement: {zoneId: "zone-1", x: -1, y: 0, rotation: 0}}], reason: "Test"},
        {placements: [{tableId: "table-1", placement: {zoneId: "zone-1", x: 0, y: 1.5, rotation: 0}}], reason: "Test"},
        {placements: [{tableId: "table-1", placement: {zoneId: "zone-1", x: 0, y: 0, rotation: 45}}], reason: "Test"},
        {placements: [{tableId: "table-1", placement: undefined as unknown as null}], reason: "Test"},
        {placements: [
            {tableId: "table-1", placement: {zoneId: "zone-1", x: 0, y: 0, rotation: 0}},
            {tableId: "table-1", placement: null}
        ], reason: "Test"},
        {placements: [{tableId: "table-1", placement: null}], reason: "   "}
    ])("rejects invalid placement update %o", async command => {
        const {layoutStore, layoutService, layout} = await setup();

        await expect(layoutService.updatePlacements(layout.id, command, "staff-1")).rejects.toThrow(BadRequest);
        expect(await layoutStore.getEventsById(layout.id)).toHaveLength(1);
    });

    it("rejects placement updates for an unknown layout", async () => {
        const {layoutService} = await setup();

        await expect(layoutService.placeTable("missing", "table-1", {zoneId: "zone-1", x: 0, y: 0, rotation: 0}, "Test", "staff-1"))
            .rejects.toThrow(LayoutNotFoundError);
        await expect(layoutService.unplaceTable("missing", "table-1", "Test", "staff-1"))
            .rejects.toThrow(LayoutNotFoundError);
    });

    it("rejects placements for unknown tables or zones when views are provided", async () => {
        const {layoutService, layout, tableService, zoneService} = await setup(true);
        const table = await tableService.createTable(new TableDto({name: "T1", shape: "square", minCapacity: 2, maxCapacity: 4}));
        const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

        await expect(layoutService.placeTable(layout.id, "missing-table", {zoneId: zone.id, x: 0, y: 0, rotation: 0}, "Test", "staff-1"))
            .rejects.toThrow(BadRequest);
        await expect(layoutService.placeTable(layout.id, table.id, {zoneId: "missing-zone", x: 0, y: 0, rotation: 0}, "Test", "staff-1"))
            .rejects.toThrow(BadRequest);
        await expect(layoutService.unplaceTable(layout.id, "missing-table", "Test", "staff-1")).rejects.toThrow(BadRequest);

        const placed = await layoutService.placeTable(layout.id, table.id, {zoneId: zone.id, x: 0, y: 0, rotation: 0}, "Test", "staff-1");
        expect(placed.placements).toEqual([{tableId: table.id, zoneId: zone.id, x: 0, y: 0, rotation: 0}]);
    });
});

describe("LayoutService placement geometry", () => {
    const activeFrom = new Date("2020-01-01T00:00:00.000Z");

    async function setupGeometry() {
        const layoutStore = new InMemoryLayoutEventStore();
        const zoneStore = new InMemoryZoneEventStore();
        const tableStore = new InMemoryEventStore();
        const tableView = new TableViewService(tableStore);
        const tableService = new TableService(tableStore, tableView);
        const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        const layoutService = new LayoutService(
            layoutStore, new LayoutViewService(layoutStore), tableView, new ZoneViewService(zoneStore)
        );
        const layout = await layoutService.createLayout({name: "Wochenende", activeFrom}, "staff-1");
        const innen = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
        const terrasse = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");
        const square = (name: string) => tableService.createTable(new TableDto({name, shape: "square", minCapacity: 2, maxCapacity: 4}));
        const a = await square("A");
        const b = await square("B");
        const rect = await tableService.createTable(new TableDto({
            name: "R", shape: "rectangle", minCapacity: 4, maxCapacity: 6, width: 120, depth: 80
        }));
        const narrow = await zoneService.createZone({name: "Schmal", width: 100, depth: 600}, "staff-1");
        const shallow = await zoneService.createZone({name: "Flach", width: 800, depth: 100}, "staff-1");
        return {layoutStore, layoutService, layout, innen, terrasse, narrow, shallow, a, b, rect};
    }

    it("allows a table exactly on the right and bottom zone edge", async () => {
        const {layoutService, layout, innen, a} = await setupGeometry();

        const placed = await layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x: 720, y: 520, rotation: 0}, "Stellen", "staff-1");

        expect(placed.placements).toHaveLength(1);
    });

    it.each([[721, 0], [0, 521]])("rejects a table exceeding the zone at (%p, %p) with 400", async (x, y) => {
        const {layoutService, layout, innen, a} = await setupGeometry();

        const attempt = layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x, y, rotation: 0}, "Stellen", "staff-1");

        await expect(attempt).rejects.toThrow(BadRequest);
        await expect(layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x, y, rotation: 0}, "Stellen", "staff-1"))
            .rejects.toThrow("Table " + a.id + " does not fit inside zone " + innen.id);
        expect((await layoutService.getLayoutById(layout.id)).placements).toEqual([]);
    });

    it("accounts for rotation 90 and 270 swapping width and depth", async () => {
        const {layoutService, layout, narrow, shallow, rect} = await setupGeometry();

        await expect(layoutService.placeTable(layout.id, rect.id, {zoneId: narrow.id, x: 0, y: 0, rotation: 0}, "Stellen", "staff-1"))
            .rejects.toThrow(BadRequest);
        await expect(layoutService.placeTable(layout.id, rect.id, {zoneId: narrow.id, x: 0, y: 0, rotation: 90}, "Stellen", "staff-1"))
            .resolves.toMatchObject({placements: [{tableId: rect.id, rotation: 90}]});
        await expect(layoutService.placeTable(layout.id, rect.id, {zoneId: shallow.id, x: 0, y: 0, rotation: 0}, "Stellen", "staff-1"))
            .resolves.toMatchObject({placements: [{tableId: rect.id, rotation: 0}]});
        await expect(layoutService.placeTable(layout.id, rect.id, {zoneId: shallow.id, x: 0, y: 0, rotation: 270}, "Stellen", "staff-1"))
            .rejects.toThrow("does not fit inside zone " + shallow.id);
    });

    it("rejects overlapping tables in the same zone with 400", async () => {
        const {layoutService, layout, innen, a, b} = await setupGeometry();
        await layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x: 100, y: 100, rotation: 0}, "Stellen", "staff-1");

        await expect(layoutService.placeTable(layout.id, b.id, {zoneId: innen.id, x: 150, y: 150, rotation: 0}, "Stellen", "staff-1"))
            .rejects.toThrow("Table " + a.id + " overlaps table " + b.id + " in zone " + innen.id);
    });

    it("allows tables touching edge to edge horizontally and vertically", async () => {
        const {layoutService, layout, innen, a, b} = await setupGeometry();
        await layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x: 100, y: 100, rotation: 0}, "Stellen", "staff-1");

        await expect(layoutService.placeTable(layout.id, b.id, {zoneId: innen.id, x: 180, y: 100, rotation: 0}, "Stellen", "staff-1"))
            .resolves.toHaveProperty("placements.length", 2);
        await expect(layoutService.placeTable(layout.id, b.id, {zoneId: innen.id, x: 100, y: 180, rotation: 0}, "Stellen", "staff-1"))
            .resolves.toHaveProperty("placements.length", 2);
    });

    it("allows tables at the same coordinates in different zones", async () => {
        const {layoutService, layout, innen, terrasse, a, b} = await setupGeometry();
        await layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x: 50, y: 50, rotation: 0}, "Stellen", "staff-1");

        await expect(layoutService.placeTable(layout.id, b.id, {zoneId: terrasse.id, x: 50, y: 50, rotation: 0}, "Stellen", "staff-1"))
            .resolves.toHaveProperty("placements.length", 2);
    });

    it("allows swapping two tables in one updatePlacements call", async () => {
        const {layoutService, layout, innen, a, b} = await setupGeometry();
        await layoutService.updatePlacements(layout.id, {
            placements: [
                {tableId: a.id, placement: {zoneId: innen.id, x: 0, y: 0, rotation: 0}},
                {tableId: b.id, placement: {zoneId: innen.id, x: 200, y: 0, rotation: 0}}
            ],
            reason: "Stellen"
        }, "staff-1");

        const swapped = await layoutService.updatePlacements(layout.id, {
            placements: [
                {tableId: a.id, placement: {zoneId: innen.id, x: 200, y: 0, rotation: 0}},
                {tableId: b.id, placement: {zoneId: innen.id, x: 0, y: 0, rotation: 0}}
            ],
            reason: "Tauschen"
        }, "staff-1");

        expect(swapped.placements).toEqual(expect.arrayContaining([
            {tableId: a.id, zoneId: innen.id, x: 200, y: 0, rotation: 0},
            {tableId: b.id, zoneId: innen.id, x: 0, y: 0, rotation: 0}
        ]));
    });

    it("allows unplacing table A and placing table B at A's old coordinates in one call", async () => {
        const {layoutService, layout, innen, a, b} = await setupGeometry();
        await layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x: 100, y: 100, rotation: 0}, "Stellen", "staff-1");

        const updated = await layoutService.updatePlacements(layout.id, {
            placements: [
                {tableId: a.id, placement: null},
                {tableId: b.id, placement: {zoneId: innen.id, x: 100, y: 100, rotation: 0}}
            ],
            reason: "Ersetzen"
        }, "staff-1");

        expect(updated.placements).toEqual([{tableId: b.id, zoneId: innen.id, x: 100, y: 100, rotation: 0}]);
    });

    it("rejects moving table A onto an unchanged table B with 400 and stores nothing", async () => {
        const {layoutStore, layoutService, layout, innen, a, b} = await setupGeometry();
        await layoutService.updatePlacements(layout.id, {
            placements: [
                {tableId: a.id, placement: {zoneId: innen.id, x: 0, y: 0, rotation: 0}},
                {tableId: b.id, placement: {zoneId: innen.id, x: 300, y: 0, rotation: 0}}
            ],
            reason: "Stellen"
        }, "staff-1");
        const before = (await layoutStore.getEventsById(layout.id)).length;

        await expect(layoutService.placeTable(layout.id, a.id, {zoneId: innen.id, x: 320, y: 0, rotation: 0}, "Umstellen", "staff-1"))
            .rejects.toThrow("overlaps table " + b.id);

        expect(await layoutStore.getEventsById(layout.id)).toHaveLength(before);
    });
});
