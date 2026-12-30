import {randomUUID} from "node:crypto";
import {createPrismaClient} from "../prisma/client";
import {DatabaseSnapshotStore} from "./snapshot.store";

const prisma = createPrismaClient();
const store = new DatabaseSnapshotStore(prisma);

describe("DatabaseSnapshotStore", () => {
    const projection = `TEST_${randomUUID()}`;

    afterAll(async () => {
        await prisma.snapshot.deleteMany({where: {projection}});
        await prisma.$disconnect();
    });

    test("finds the snapshot with the highest position of the requested projection version", async () => {
        await store.save({projection, projectionVersion: 1, position: 5, state: {tables: ["a"]}});
        await store.save({projection, projectionVersion: 1, position: 9, state: {tables: ["a", "b"]}});
        await store.save({projection, projectionVersion: 2, position: 12, state: {tables: []}});

        await expect(store.findLatest(projection, 1)).resolves.toEqual({
            projection, projectionVersion: 1, position: 9, state: {tables: ["a", "b"]}
        });
        await expect(store.findLatest(projection, 3)).resolves.toBeUndefined();
    });

    test("replaces the state when the same position is saved again", async () => {
        await store.save({projection, projectionVersion: 4, position: 1, state: {tables: ["old"]}});
        await store.save({projection, projectionVersion: 4, position: 1, state: {tables: ["new"]}});

        await expect(store.findLatest(projection, 4)).resolves.toMatchObject({state: {tables: ["new"]}});
    });
});
