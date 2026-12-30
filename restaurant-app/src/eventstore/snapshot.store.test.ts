import {InMemorySnapshotStore} from "./snapshot.store";

describe("InMemorySnapshotStore", () => {
    test("returns the state as the database would store it in JSONB", async () => {
        const store = new InMemorySnapshotStore();

        await store.save({
            projection: "P", projectionVersion: 1, position: 1,
            state: {at: new Date("2030-01-15T10:00:00.000Z"), tables: new Map([["t1", true]])}
        });

        await expect(store.findLatest("P", 1)).resolves.toMatchObject({
            state: {at: "2030-01-15T10:00:00.000Z", tables: {}}
        });
    });
});
