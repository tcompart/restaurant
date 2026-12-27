import {Request} from "express";
import {createZoneRoute, getZonesRoute, updateZoneRoute} from "./zone.routes";
import {ZoneController} from "./zone.ctrl";
import {ZoneConcurrencyError} from "../error/errorHandling";
import * as services from "../bootstrap/service-injection";
import {InMemoryZoneEventStore} from "./history/zone.event.repository";
import {ZoneViewService} from "./history/zone.view.service";
import ZoneService from "./zone.service";
import {createResponse, sentJson} from "../http/http.test.fixture";

type RequestParts = { params?: Record<string, unknown>; body?: unknown; user?: { id: string } };

function createRequest(parts: RequestParts = {}): Request {
    return {params: {}, user: {id: "staff-1"}, ...parts} as unknown as Request;
}

describe("zone routes", () => {
    let zoneStore: InMemoryZoneEventStore;
    let zoneService: ZoneService;

    beforeEach(() => {
        zoneStore = new InMemoryZoneEventStore();
        zoneService = new ZoneService(zoneStore, new ZoneViewService(zoneStore));
        jest.spyOn(services, "getZoneEventStore").mockReturnValue(zoneStore);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const missingUsers = [undefined, {id: ""}, {id: "   "}];

    describe("GET /zones", () => {
        test("returns all zones", async () => {
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
            const res = createResponse();

            await getZonesRoute()(createRequest(), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res).zones.map((item: { id: string }) => item.id)).toEqual([zone.id]);
        });
    });

    describe("POST /zones", () => {
        test("creates a zone and records the authenticated user as actor", async () => {
            const res = createResponse();

            await createZoneRoute()(createRequest({
                body: {name: "Innenraum", width: 800, depth: 600},
                user: {id: "staff-7"}
            }), res);

            expect(res.status).toHaveBeenCalledWith(201);
            const {zone} = sentJson(res);
            expect((await zoneStore.getEventsById(zone.id))[0]).toMatchObject({eventType: "ZONE_CREATED", createdBy: "staff-7"});
        });

        test.each(missingUsers)("responds with 401 when the authenticated user id is %o", async user => {
            const res = createResponse();

            await createZoneRoute()(createRequest({body: {name: "Innenraum", width: 800, depth: 600}, user}), res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(sentJson(res)).toEqual({message: "Unauthorized"});
            expect(await zoneStore.getEvents()).toEqual([]);
        });

        test("responds with 400 for an invalid body", async () => {
            const res = createResponse();

            await createZoneRoute()(createRequest({body: {name: "Innenraum"}, user: undefined}), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });
    });

    describe("PATCH /zones/:zoneId", () => {
        const update = {name: "Hauptraum", width: 900, depth: 600, isActive: false, reason: "Umbau"};

        test("updates a zone and records the authenticated user as actor", async () => {
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
            const res = createResponse();

            await updateZoneRoute()(createRequest({params: {zoneId: zone.id}, body: update, user: {id: "staff-8"}}), res);

            expect(res.status).toHaveBeenCalledWith(200);
            const events = await zoneStore.getEventsById(zone.id);
            expect(events.length).toBeGreaterThan(1);
            expect(events.slice(1).every(event => event.createdBy === "staff-8")).toBe(true);
        });

        test.each(missingUsers)("responds with 401 when the authenticated user id is %o", async user => {
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
            const res = createResponse();

            await updateZoneRoute()(createRequest({params: {zoneId: zone.id}, body: update, user}), res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(sentJson(res)).toEqual({message: "Unauthorized"});
            expect(await zoneStore.getEventsById(zone.id)).toHaveLength(1);
        });

        test("responds with 404 for an unknown zone", async () => {
            const res = createResponse();

            await updateZoneRoute()(createRequest({params: {zoneId: "missing"}, body: update}), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });
    });

    describe("GET /zones (additional)", () => {
        test("returns an empty list when no zones exist", async () => {
            const res = createResponse();

            await getZonesRoute()(createRequest(), res);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res)).toEqual({zones: []});
        });

        test("responds with 500 when reading zones fails unexpectedly", async () => {
            jest.spyOn(zoneStore, "getEvents").mockRejectedValueOnce(new Error("store unavailable"));
            const res = createResponse();

            await getZonesRoute()(createRequest(), res);

            expect(res.status).toHaveBeenCalledWith(500);
        });
    });

    describe("POST /zones (additional)", () => {
        test.each([
            undefined,
            {},
            {name: "Innenraum", width: 800},
            {name: 5, width: 800, depth: 600},
            {name: "Innenraum", width: "800", depth: 600},
            {name: "Innenraum", width: 800, depth: "600"}
        ])("responds with 400 for invalid body %o", async body => {
            const res = createResponse();

            await createZoneRoute()(createRequest({body}), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(await zoneStore.getEvents()).toEqual([]);
        });

        test.each([
            {name: "   ", width: 800, depth: 600},
            {name: "Innenraum", width: 0, depth: 600},
            {name: "Innenraum", width: 800, depth: 1.5}
        ])("responds with 400 when the service rejects %o", async body => {
            const res = createResponse();

            await createZoneRoute()(createRequest({body}), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(await zoneStore.getEvents()).toEqual([]);
        });
    });

    describe("PATCH /zones/:zoneId (additional)", () => {
        const update = {name: "Hauptraum", width: 900, depth: 600, isActive: false, reason: "Umbau"};

        test.each([
            {params: {}, body: update},
            {params: {zoneId: ["a"]}, body: update},
            {params: {zoneId: "zone-1"}, body: undefined},
            {params: {zoneId: "zone-1"}, body: {name: "Hauptraum", width: 900, depth: 600, isActive: false}},
            {params: {zoneId: "zone-1"}, body: {...update, isActive: "false"}},
            {params: {zoneId: "zone-1"}, body: {...update, width: "900"}}
        ])("responds with 400 for invalid request %o", async parts => {
            const res = createResponse();

            await updateZoneRoute()(createRequest(parts), res);

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test("responds with 400 for an empty reason", async () => {
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
            const res = createResponse();

            await updateZoneRoute()(createRequest({params: {zoneId: zone.id}, body: {...update, reason: "  "}}), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(await zoneStore.getEventsById(zone.id)).toHaveLength(1);
        });

        test("responds with 409 on a concurrent change", async () => {
            const zone = await zoneService.createZone({name: "Innenraum", width: 800, depth: 600}, "staff-1");
            jest.spyOn(zoneStore, "append").mockRejectedValueOnce(new ZoneConcurrencyError(zone.id));
            const res = createResponse();

            await updateZoneRoute()(createRequest({params: {zoneId: zone.id}, body: update}), res);

            expect(res.status).toHaveBeenCalledWith(409);
        });
    });

    describe("ZoneController", () => {
        test("uses an in-memory store when none is given", async () => {
            const controller = new ZoneController();

            const created = await controller.createZone({name: "Terrasse", width: 500, depth: 400}, "staff-1");
            const updated = await controller.updateZone(created.id, {
                name: "Terrasse", width: 500, depth: 400, isActive: false, reason: "Winterpause"
            }, "staff-2");

            expect(updated).toEqual({...created, isActive: false});
            expect(await controller.getAllZones()).toEqual([updated]);
        });
    });
});
