import ZoneService from "./zone.service";
import {InMemoryZoneEventStore} from "./history/zone.event.repository";
import {applyZoneEvent, replayZones, ZoneViewService} from "./history/zone.view.service";
import {BadRequest, ZoneConcurrencyError, ZoneNotFoundError} from "../error/errorHandling";

describe("ZoneService", () => {
    function createServices() {
        const zoneStore = new InMemoryZoneEventStore();
        const zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        return {zoneStore, zoneService};
    }

    it("creates an active zone and records ZONE_CREATED with actor", async () => {
        const {zoneStore, zoneService} = createServices();

        const created = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

        expect(created).toMatchObject({name: "Innenraum", width: 800, depth: 600, isActive: true});
        const events = await zoneStore.getEventsById(created.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({eventType: "ZONE_CREATED", createdBy: "staff-1", version: 1});
    });

    it.each([
        {name: "   ", width: 800, depth: 600},
        {name: "Innenraum", width: 0, depth: 600},
        {name: "Innenraum", width: 800, depth: -10},
        {name: "Innenraum", width: 800.5, depth: 600}
    ])("rejects invalid zone creation input %o", async input => {
        const {zoneService} = createServices();
        await expect(zoneService.createZone(input, "staff-1")).rejects.toThrow(BadRequest);
    });

    it("records only changed aspects as events when updating a zone", async () => {
        const {zoneStore, zoneService} = createServices();
        const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

        const updated = await zoneService.updateZone(zone.id, {
            name: "Hauptraum",
            width: 900,
            depth: 600,
            isActive: false,
            reason: "Umbau"
        }, "staff-2");

        expect(updated).toEqual({
            id: zone.id,
            name: "Hauptraum",
            width: 900,
            depth: 600,
            isActive: false
        });
        const events = await zoneStore.getEventsById(zone.id);
        expect(events.map(e => e.eventType)).toEqual([
            "ZONE_CREATED",
            "ZONE_RENAMED",
            "ZONE_RESIZED",
            "ZONE_DEACTIVATED"
        ]);
        expect(events.slice(1).every(e => e.createdBy === "staff-2" && e.reason === "Umbau")).toBe(true);
    });

    it("appends no events when update matches current state", async () => {
        const {zoneStore, zoneService} = createServices();
        const zone = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");

        await zoneService.updateZone(zone.id, {
            name: "Terrasse",
            width: 500,
            depth: 400,
            isActive: true,
            reason: "Prüfung"
        }, "staff-1");

        expect(await zoneStore.getEventsById(zone.id)).toHaveLength(1);
    });

    it("rejects update without reason or for unknown zone", async () => {
        const {zoneService} = createServices();
        const zone = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");

        await expect(zoneService.updateZone(zone.id, {
            name: "Terrasse",
            width: 500,
            depth: 400,
            isActive: false,
            reason: "   "
        }, "staff-1")).rejects.toThrow(BadRequest);

        await expect(zoneService.updateZone("non-existent", {
            name: "Terrasse",
            width: 500,
            depth: 400,
            isActive: true,
            reason: "Test"
        }, "staff-1")).rejects.toThrow(ZoneNotFoundError);
    });

    it("throws ZoneConcurrencyError when expected version is stale", async () => {
        const {zoneStore, zoneService} = createServices();
        const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

        await expect(zoneStore.append([{
            eventType: "ZONE_DEACTIVATED",
            zoneId: zone.id,
            createdAt: new Date(),
            createdBy: "staff-1",
            occurredAt: new Date(),
            reason: "Test",
            payload: {isActive: false}
        }], 99)).rejects.toThrow(ZoneConcurrencyError);
    });3

    it("rejects names and reasons longer than 255 characters", async () => {
        const {zoneService} = createServices();
        const long = "x".repeat(256);

        await expect(zoneService.createZone({name: long, width: 800, depth: 600}, "staff-1")).rejects.toThrow(BadRequest);
        const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
        await expect(zoneService.updateZone(zone.id, {
            name: "Innenraum", width: 800, depth: 600, isActive: true, reason: long
        }, "staff-1")).rejects.toThrow(BadRequest);
    });

    it("reactivates a deactivated zone and uses the default view", async () => {
        const zoneStore = new InMemoryZoneEventStore();
        const zoneService = new ZoneService(zoneStore);
        const zone = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");
        await zoneService.updateZone(zone.id, {
            name: "Terrasse", width: 500, depth: 400, isActive: false, reason: "Winterpause"
        }, "staff-1");

        const reactivated = await zoneService.updateZone(zone.id, {
            name: "Terrasse", width: 500, depth: 400, isActive: true, reason: "Saisonstart"
        }, "staff-2");

        expect(reactivated.isActive).toBe(true);
        expect((await zoneStore.getEventsById(zone.id)).map(e => e.eventType))
            .toEqual(["ZONE_CREATED", "ZONE_DEACTIVATED", "ZONE_ACTIVATED"]);
    });

    it("returns a zone by id and throws ZoneNotFoundError for an unknown id", async () => {
        const {zoneService} = createServices();
        const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

        await expect(zoneService.getZoneById(zone.id)).resolves.toEqual(zone);
        await expect(zoneService.getZoneById("missing")).rejects.toThrow(ZoneNotFoundError);
    });

    describe("zone view", () => {
        it("returns null for an unknown zone and its version otherwise", async () => {
            const {zoneStore, zoneService} = createServices();
            const view = new ZoneViewService(zoneStore);
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");

            await expect(view.findZoneById("missing")).resolves.toBeNull();
            await expect(view.findZoneById(zone.id)).resolves.toEqual(zone);
            await expect(view.getZoneWithVersion(zone.id)).resolves.toEqual({zone, version: 1});
            await expect(view.getZoneWithVersion("missing")).rejects.toThrow(ZoneNotFoundError);
        });

        it("rejects events for a zone that was never created", () => {
            expect(() => applyZoneEvent(undefined, {
                eventType: "ZONE_RENAMED",
                zoneId: "missing",
                createdAt: new Date(),
                createdBy: "staff-1",
                occurredAt: new Date(),
                payload: {oldName: "a", newName: "b"}
            })).toThrow("Received ZONE_RENAMED for unknown zone missing");
        });

        it("replays activation after deactivation", async () => {
            const {zoneStore, zoneService} = createServices();
            const zone = await zoneService.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");
            for (const isActive of [false, true]) {
                await zoneService.updateZone(zone.id, {
                    name: "Terrasse", width: 500, depth: 400, isActive, reason: "Saison"
                }, "staff-1");
            }

            expect(replayZones(await zoneStore.getEvents())).toEqual([zone]);
        });
    });
});

describe("ZoneService defensive validation", () => {
    it("rejects a missing zone name", async () => {
        const zoneService = new ZoneService(new InMemoryZoneEventStore());

        await expect(zoneService.createZone({name: undefined as unknown as string, width: 800, depth: 600}, "staff-1"))
            .rejects.toThrow(BadRequest);
    });
});
