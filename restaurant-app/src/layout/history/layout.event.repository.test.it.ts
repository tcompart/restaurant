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
import LayoutService from "../layout.service";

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
        const {layout, version} = await view.getLayoutById(layoutId);
        expect(version).toBe(3);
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
            const {layout, version} = await view.getLayoutById(layoutId);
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

    it.each(["layout", "placements"] as const)(
        "rejects a concurrent %s change when both services read the same version",
        async kind => {
            const layoutId = crypto.randomUUID();
            await repository.append([created(layoutId)]);
            const view = new LayoutViewService(repository);
            const getLayout = view.getLayoutById.bind(view);
            let release!: () => void;
            const bothRead = new Promise<void>(resolve => { release = resolve; });
            let reads = 0;
            jest.spyOn(view, "getLayoutById").mockImplementation(async id => {
                const result = await getLayout(id);
                if (++reads === 2) release();
                await bothRead;
                return result;
            });
            const service = new LayoutService(repository, view);
            const update = (index: number) => kind === "layout"
                ? service.updateLayout(layoutId, {name: `Layout ${index}`, isActive: true, reason: "Parallel"}, "staff")
                : service.updatePlacements(layoutId, {
                    placements: [{tableId: `table-${index}`, placement: {zoneId: "zone", x: 0, y: 0, rotation: 0}}],
                    reason: "Parallel"
                }, "staff");

            const results = await Promise.allSettled([update(1), update(2)]);

            expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
            expect(results.find(result => result.status === "rejected")).toMatchObject({
                reason: expect.any(LayoutConcurrencyError)
            });
            const events = await repository.getEventsById(layoutId);
            expect(events.map(event => event.version)).toEqual([1, 2]);
            expect(events[1].eventType).toBe(kind === "layout" ? "LAYOUT_RENAMED" : "TABLE_PLACED");
        }
    );

    it.each(["layout", "placements"] as const)(
        "rejects a concurrent change even when the %s request would be a no-op",
        async kind => {
            const layoutId = crypto.randomUUID();
            await repository.append([created(layoutId)]);
            const view = new LayoutViewService(repository);
            const getLayout = view.getLayoutById.bind(view);
            let release!: () => void;
            let notifyRead!: () => void;
            const paused = new Promise<void>(resolve => { release = resolve; });
            const read = new Promise<void>(resolve => { notifyRead = resolve; });
            jest.spyOn(view, "getLayoutById").mockImplementation(async id => {
                const result = await getLayout(id);
                notifyRead();
                await paused;
                return result;
            });
            const service = new LayoutService(repository, view);
            // noinspection ES6MissingAwait - the promise is intentionally not awaited
            const unchangedPromise = kind === "layout"
                ? service.updateLayout(layoutId, {name: "Wochenende", isActive: true, reason: "Test"}, "staff")
                : service.updatePlacements(layoutId, {placements: [{tableId: "table", placement: null}], reason: "Test"}, "staff");
            try {
                await read;
                await new LayoutService(repository).updateLayout(layoutId, {
                    name: "Changed", isActive: true, reason: "Parallel"
                }, "staff");
            } finally {
                release();
            }

            await expect(unchangedPromise).rejects.toThrow(LayoutConcurrencyError);
            expect((await repository.getEventsById(layoutId)).map(event => event.version)).toEqual([1, 2]);
        }
    );
});
