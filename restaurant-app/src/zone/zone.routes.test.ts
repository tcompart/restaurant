import {Request} from "express";
import {createZoneRoute, getZonesRoute, updateZoneRoute} from "./zone.routes";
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
});
