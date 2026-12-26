import crypto from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {createPrismaClient} from "../../prisma/client";
import {DatabaseLayoutEventRepository} from "./layout.event.repository";
import {
    createLayoutActivatedEvent,
    createLayoutCreatedEvent,
    createLayoutDeactivatedEvent,
    createLayoutRenamedEvent
} from "./layout.event";
import {LayoutViewService} from "./layout.view.service";
import {LayoutConcurrencyError} from "../../error/errorHandling";

describe("DatabaseLayoutEventRepository (integration)", () => {
    let prisma: PrismaClient;
    let repository: DatabaseLayoutEventRepository;
    const activeFrom = new Date("2030-01-04T00:00:00.000Z");
    const activeUntil = new Date("2030-01-06T00:00:00.000Z");

    const created = (layoutId: string, name = "Wochenende") => createLayoutCreatedEvent(layoutId, "staff-1", new Date(), {
        layoutId,
        name,
        isActive: true,
        activeFrom,
        activeUntil
    });

    beforeAll(() => {
        prisma = createPrismaClient();
        repository = new DatabaseLayoutEventRepository(prisma);
    });

    beforeEach(async () => {
        await prisma.layoutHistory.deleteMany();
        await prisma.layout.deleteMany();
    });

    afterAll(async () => {
        await prisma.layoutHistory.deleteMany();
        await prisma.layout.deleteMany();
        await prisma.$disconnect();
    });

    it("persists and replays layout history events in order with Date payloads", async () => {
        const layoutId = crypto.randomUUID();
        const now = new Date();
        await repository.append([created(layoutId)]);
        await repository.append([
            createLayoutRenamedEvent(layoutId, "staff-2", now, {oldName: "Wochenende", newName: "Silvester"}, "Umbau"),
            createLayoutDeactivatedEvent(layoutId, "staff-2", now, "Pause")
        ], 1);

        const events = await repository.getEventsById(layoutId);
        expect(events.map(event => event.version)).toEqual([1, 2, 3]);
        expect(events[0].eventType).toBe("LAYOUT_CREATED");
        if (events[0].eventType === "LAYOUT_CREATED") {
            expect(events[0].payload.activeFrom).toBeInstanceOf(Date);
            expect(events[0].payload.activeFrom).toEqual(activeFrom);
            expect(events[0].payload.activeUntil).toEqual(activeUntil);
        }

        const view = new LayoutViewService(repository);
        const layout = await view.getLayoutById(layoutId);
        expect(layout).toEqual({
            id: layoutId,
            name: "Silvester",
            isActive: false,
            activeFrom,
            activeUntil,
            placements: []
        });
    });

    it("serializes concurrent updates on the same layout via SELECT ... FOR UPDATE", async () => {
        const layoutId = crypto.randomUUID();
        await repository.append([created(layoutId)]);

        const update = (newName: string) => repository.withLockedLayouts([layoutId], async txStore => {
            const view = new LayoutViewService(txStore);
            const {layout, version} = await view.getLayoutWithVersion(layoutId);
            await txStore.append([
                createLayoutRenamedEvent(layoutId, "staff-1", new Date(), {oldName: layout.name, newName}, "Parallel rename")
            ], version);
        });

        await Promise.all([update("A"), update("B")]);

        const events = await repository.getEventsById(layoutId);
        expect(events).toHaveLength(3);
        expect(events.map(e => e.version)).toEqual([1, 2, 3]);
    });

    it("lets only one of two concurrent writers on the same version succeed", async () => {
        const layoutId = crypto.randomUUID();
        await repository.append([created(layoutId)]);

        const results = await Promise.allSettled([
            repository.append([createLayoutActivatedEvent(layoutId, "first", new Date())], 1),
            repository.append([createLayoutDeactivatedEvent(layoutId, "second", new Date(), "Parallel")], 1)
        ]);

        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(results.find(result => result.status === "rejected")).toMatchObject({
            reason: expect.any(LayoutConcurrencyError)
        });
        await expect(repository.getEventsById(layoutId)).resolves.toHaveLength(2);
    });
});
