import crypto from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {createPrismaClient} from "../../prisma/client";
import {DatabaseZoneEventRepository} from "./zone.event.repository";
import {
    createZoneCreatedEvent,
    createZoneDeactivatedEvent,
    createZoneRenamedEvent,
    createZoneResizedEvent
} from "./zone.event";
import {ZoneViewService} from "./zone.view.service";

describe("DatabaseZoneEventRepository (integration)", () => {
    let prisma: PrismaClient;
    let repository: DatabaseZoneEventRepository;

    beforeAll(() => {
        prisma = createPrismaClient();
        repository = new DatabaseZoneEventRepository(prisma);
    });

    beforeEach(async () => {
        await prisma.zoneHistory.deleteMany();
        await prisma.zone.deleteMany();
    });

    afterAll(async () => {
        await prisma.zoneHistory.deleteMany();
        await prisma.zone.deleteMany();
        await prisma.$disconnect();
    });

    it("persists and replays zone history events in order", async () => {
        const zoneId = crypto.randomUUID();
        const now = new Date();
        await repository.append([
            createZoneCreatedEvent(zoneId, "staff-1", now, {
                name: "Innenraum",
                width: 800,
                depth: 600,
                isActive: true
            })
        ]);
        await repository.append([
            createZoneRenamedEvent(zoneId, "staff-2", now, {oldName: "Innenraum", newName: "Hauptraum"}, "Umbau"),
            createZoneResizedEvent(zoneId, "staff-2", now, {
                oldWidth: 800,
                oldDepth: 600,
                newWidth: 900,
                newDepth: 650
            }, "Umbau"),
            createZoneDeactivatedEvent(zoneId, "staff-2", now, "Pause")
        ], 1);

        const view = new ZoneViewService(repository);
        const zone = await view.getZoneById(zoneId);
        expect(zone).toEqual({
            id: zoneId,
            name: "Hauptraum",
            width: 900,
            depth: 650,
            isActive: false
        });
    });

    it("serializes concurrent updates on the same zone via SELECT ... FOR UPDATE", async () => {
        const zoneId = crypto.randomUUID();
        await repository.append([
            createZoneCreatedEvent(zoneId, "staff-1", new Date(), {
                name: "Innenraum",
                width: 800,
                depth: 600,
                isActive: true
            })
        ]);

        const update = (newWidth: number) => repository.withLockedZones([zoneId], async txStore => {
            const view = new ZoneViewService(txStore);
            const {zone, version} = await view.getZoneWithVersion(zoneId);
            await txStore.append([
                createZoneResizedEvent(zoneId, "staff-1", new Date(), {
                    oldWidth: zone.width,
                    oldDepth: zone.depth,
                    newWidth,
                    newDepth: zone.depth
                }, "Parallel resize")
            ], version);
        });

        await Promise.all([update(850), update(900)]);

        const events = await repository.getEventsById(zoneId);
        expect(events).toHaveLength(3);
        expect(events.map(e => e.version)).toEqual([1, 2, 3]);
    });
});
