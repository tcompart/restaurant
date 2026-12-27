import {applyLayoutEvent, LayoutViewService, replayLayouts} from "./layout.view.service";
import {Layout, selectActiveLayout} from "../layout";
import {InMemoryLayoutEventStore} from "./layout.event.repository";
import {
    createLayoutActivatedEvent,
    createLayoutCreatedEvent,
    createLayoutDeactivatedEvent,
    createLayoutRenamedEvent,
    LayoutCreatedEvent,
    createTablePlacedEvent,
    createTableUnplacedEvent
} from "./layout.event";
import {LayoutNotFoundError} from "../../error/errorHandling";

const activeFrom = new Date("2030-01-04T00:00:00.000Z");
const activeUntil = new Date("2030-01-06T00:00:00.000Z");

const created = (layoutId: string, name = "Wochenende", until?: Date): LayoutCreatedEvent => createLayoutCreatedEvent(
    layoutId, "staff-1", new Date("2030-01-01T09:00:00.000Z"),
    {layoutId, name, isActive: true, activeFrom, ...(until ? {activeUntil: until} : {})}
);

describe("LayoutViewService", () => {
    describe("applyLayoutEvent / replayLayouts", () => {
        it("creates a layout from LAYOUT_CREATED including activeFrom and activeUntil", () => {
            expect(applyLayoutEvent(undefined, created("layout-1", "Wochenende", activeUntil))).toEqual({
                id: "layout-1",
                name: "Wochenende",
                isActive: true,
                activeFrom,
                activeUntil,
                placements: []
            });
        });

        it("omits activeUntil when LAYOUT_CREATED has none", () => {
            const layout = applyLayoutEvent(undefined, created("layout-1"));

            expect(layout).toEqual({id: "layout-1", name: "Wochenende", isActive: true, activeFrom, placements: []});
            expect("activeUntil" in layout).toBe(false);
        });

        it("converts ISO date strings in LAYOUT_CREATED payloads into Date objects", () => {
            const event = created("layout-1", "Silvester", activeUntil);
            const jsonEvent = {
                ...event,
                payload: {
                    ...event.payload,
                    activeFrom: activeFrom.toISOString() as unknown as Date,
                    activeUntil: activeUntil.toISOString() as unknown as Date
                }
            };

            const layout = applyLayoutEvent(undefined, jsonEvent);

            expect(layout.activeFrom).toBeInstanceOf(Date);
            expect(layout.activeFrom).toEqual(activeFrom);
            expect(layout.activeUntil).toBeInstanceOf(Date);
            expect(layout.activeUntil).toEqual(activeUntil);
        });

        it.each([undefined, null, "not-a-date", new Date("invalid"),  {}])(
            "rejects LAYOUT_CREATED with missing or invalid activeFrom %p instead of using 1970-01-01",
            value => {
                const event = created("layout-1");
                const malformed = {...event, payload: {...event.payload, activeFrom: value as unknown as Date}};

                expect(() => applyLayoutEvent(undefined, malformed))
                    .toThrow("Invalid LAYOUT_CREATED event for layout layout-1: activeFrom must be a valid date");
            }
        );

        it.each(["not-a-date", new Date("invalid"), ""] )(
            "rejects LAYOUT_CREATED with invalid activeUntil %p instead of ignoring it",
            value => {
                const event = created("layout-1");
                const malformed = {...event, payload: {...event.payload, activeUntil: value as unknown as Date}};

                expect(() => applyLayoutEvent(undefined, malformed))
                    .toThrow("Invalid LAYOUT_CREATED event for layout layout-1: activeUntil must be a valid date");
            }
        );

        it("treats a null activeUntil as absent", () => {
            const event = created("layout-1");
            const withNull = {...event, payload: {...event.payload, activeUntil: null as unknown as Date}};

            expect("activeUntil" in applyLayoutEvent(undefined, withNull)).toBe(false);
        });

        it("applies rename, deactivation and activation", () => {
            const layout = replayLayouts([
                created("layout-1", "Wochenende", activeUntil),
                createLayoutRenamedEvent("layout-1", "staff-2", new Date(), {oldName: "Wochenende", newName: "Silvester"}),
                createLayoutDeactivatedEvent("layout-1", "staff-2", new Date(), "Pause"),
                createLayoutActivatedEvent("layout-1", "staff-2", new Date(), "Zurück")
            ]);

            expect(layout).toEqual([{
                id: "layout-1",
                name: "Silvester",
                isActive: true,
                activeFrom,
                activeUntil,
                placements: []
            }]);
        });

        it("replays multiple layouts independently and keeps creation order", () => {
            const layouts = replayLayouts([
                created("layout-2", "Silvester"),
                created("layout-1", "Wochenende"),
                createLayoutDeactivatedEvent("layout-2", "staff-1", new Date(), "Vorbei")
            ]);

            expect(layouts.map(layout => [layout.id, layout.name, layout.isActive])).toEqual([
                ["layout-2", "Silvester", false],
                ["layout-1", "Wochenende", true]
            ]);
        });

        it("rejects changes for an unknown layout", () => {
            expect(() => applyLayoutEvent(undefined, createLayoutActivatedEvent("missing", "staff-1", new Date())))
                .toThrow("Received LAYOUT_ACTIVATED for unknown layout missing");
        });
    });

    describe("LayoutViewService", () => {
        async function createView() {
            const store = new InMemoryLayoutEventStore();
            await store.append([created("layout-1", "Wochenende", activeUntil)]);
            await store.append([
                createLayoutRenamedEvent("layout-1", "staff-2", new Date(), {oldName: "Wochenende", newName: "Wochenende neu"}, "Umbenennung")
            ], 1);
            await store.append([created("layout-2", "Silvester")]);
            return {store, view: new LayoutViewService(store)};
        }

        it("returns all layouts", async () => {
            const {view} = await createView();

            expect(await view.getAllLayouts()).toEqual([
                {id: "layout-1", name: "Wochenende neu", isActive: true, activeFrom, activeUntil, placements: []},
                {id: "layout-2", name: "Silvester", isActive: true, activeFrom, placements: []}
            ]);
        });

        it("returns an empty list when no layouts exist", async () => {
            const view = new LayoutViewService(new InMemoryLayoutEventStore());

            await expect(view.getAllLayouts()).resolves.toEqual([]);
        });

        it("returns a layout with its current stream version or throws if it is missing", async () => {
            const {view} = await createView();

            await expect(view.getLayoutById("layout-1")).resolves.toEqual({
                layout: {id: "layout-1", name: "Wochenende neu", isActive: true, activeFrom, activeUntil, placements: []},
                version: 2
            });
            await expect(view.getLayoutById("missing")).rejects.toThrow(LayoutNotFoundError);
        });
    });
});

describe("LayoutViewService table placements", () => {
    const base = created("layout-1");
    const placed = (tableId: string, zoneId: string, x: number, y: number, rotation: 0 | 90 | 180 | 270 = 0) =>
        createTablePlacedEvent("layout-1", "staff-1", new Date(), {tableId, zoneId, x, y, rotation});

    it("starts with no placements on LAYOUT_CREATED", () => {
        expect(applyLayoutEvent(undefined, base).placements).toEqual([]);
    });

    it("adds placements on TABLE_PLACED", () => {
        const layout = replayLayouts([
            base,
            placed("table-1", "zone-1", 100, 150),
            placed("table-2", "zone-1", 300, 150, 90)
        ]);

        expect(layout[0].placements).toEqual([
            {tableId: "table-1", zoneId: "zone-1", x: 100, y: 150, rotation: 0},
            {tableId: "table-2", zoneId: "zone-1", x: 300, y: 150, rotation: 90}
        ]);
    });

    it("replaces an existing placement of the same table when it is moved", () => {
        const layout = replayLayouts([
            base,
            placed("table-1", "zone-1", 100, 150),
            placed("table-2", "zone-1", 300, 150),
            placed("table-1", "zone-2", 50, 60, 180)
        ]);

        expect(layout[0].placements).toEqual([
            {tableId: "table-2", zoneId: "zone-1", x: 300, y: 150, rotation: 0},
            {tableId: "table-1", zoneId: "zone-2", x: 50, y: 60, rotation: 180}
        ]);
    });

    it("removes the placement of a table on TABLE_UNPLACED and ignores unplacing a table that is not placed", () => {
        const layout = replayLayouts([
            base,
            placed("table-1", "zone-1", 100, 150),
            placed("table-2", "zone-1", 300, 150),
            createTableUnplacedEvent("layout-1", "staff-1", new Date(), {tableId: "table-1"}, "Raus"),
            createTableUnplacedEvent("layout-1", "staff-1", new Date(), {tableId: "table-9"}, "Raus")
        ]);

        expect(layout[0].placements).toEqual([
            {tableId: "table-2", zoneId: "zone-1", x: 300, y: 150, rotation: 0}
        ]);
    });

    it("keeps placements separate per layout", () => {
        const layouts = replayLayouts([
            base,
            created("layout-2", "Silvester"),
            placed("table-1", "zone-1", 100, 150),
            createTablePlacedEvent("layout-2", "staff-1", new Date(), {
                tableId: "table-1", zoneId: "zone-2", x: 10, y: 20, rotation: 270
            })
        ]);

        expect(layouts.map(layout => layout.placements)).toEqual([
            [{tableId: "table-1", zoneId: "zone-1", x: 100, y: 150, rotation: 0}],
            [{tableId: "table-1", zoneId: "zone-2", x: 10, y: 20, rotation: 270}]
        ]);
    });

    it("rejects placement events for an unknown layout", () => {
        expect(() => applyLayoutEvent(undefined, placed("table-1", "zone-1", 0, 0)))
            .toThrow("Received TABLE_PLACED for unknown layout layout-1");
    });
});

describe("selectActiveLayout", () => {
    const layout = (id: string, from: string, until?: string, isActive = true): Layout => ({
        id,
        name: id,
        isActive,
        activeFrom: new Date(from),
        ...(until ? {activeUntil: new Date(until)} : {}),
        placements: []
    });

    it("returns undefined when no layout is effective", () => {
        expect(selectActiveLayout([], new Date("2030-06-01T00:00:00.000Z"))).toBeUndefined();
        expect(selectActiveLayout(
            [layout("future", "2031-01-01T00:00:00.000Z")],
            new Date("2030-06-01T00:00:00.000Z")
        )).toBeUndefined();
    });

    it("ignores deactivated layouts and layouts outside their half-open period", () => {
        const at = new Date("2030-12-31T20:00:00.000Z");
        const layouts = [
            layout("inactive", "2030-01-01T00:00:00.000Z", undefined, false),
            layout("ended", "2030-12-01T00:00:00.000Z", "2030-12-31T20:00:00.000Z"),
            layout("standard", "2030-01-01T00:00:00.000Z")
        ];

        expect(selectActiveLayout(layouts, at)?.id).toBe("standard");
    });

    it("prefers the layout with the latest activeFrom, then the highest id", () => {
        const at = new Date("2030-12-31T20:00:00.000Z");
        const layouts = [
            layout("standard", "2030-01-01T00:00:00.000Z"),
            layout("silvester", "2030-12-31T18:00:00.000Z", "2031-01-01T06:00:00.000Z"),
            layout("silvester-b", "2030-12-31T18:00:00.000Z", "2031-01-01T06:00:00.000Z")
        ];

        expect(selectActiveLayout(layouts, at)?.id).toBe("silvester-b");
        expect(selectActiveLayout(layouts, new Date("2031-01-01T06:00:00.000Z"))?.id).toBe("standard");
    });
});
