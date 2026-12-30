import {InMemoryEventStore} from "./event.store";
import {InMemorySnapshotStore} from "./snapshot.store";
import {loadProjection, ProjectionDefinition, takeSnapshot} from "./projection.loader";
import {
    createTableActivatedEvent,
    createTableCreatedEvent,
    createTableDeactivatedEvent,
    TableHistoryEvent,
    toTableEvent
} from "../table/history/event";

const created = (tableId: string) => createTableCreatedEvent(tableId, "system", new Date(), {
    name: tableId, shape: "square", minCapacity: 1, maxCapacity: 4, communityTable: false, isActive: true, setupStatus: "UNKNOWN"
});

/** Ids of the active tables, as plain data across all table streams. */
const activeTables = (version = 1): ProjectionDefinition<TableHistoryEvent, string[]> => ({
    name: "ACTIVE_TABLES",
    version,
    streamTypes: ["TABLE"],
    decode: toTableEvent,
    projection: {
        TABLE_CREATED: (ids = [], event) => event.payload.isActive ? [...ids, event.streamId] : ids,
        TABLE_ACTIVATED: (ids = [], event) => ids.includes(event.streamId) ? ids : [...ids, event.streamId],
        TABLE_DEACTIVATED: (ids = [], event) => ids.filter(id => id !== event.streamId),
        TABLE_NAME_CHANGED: (ids = []) => ids,
        TABLE_SETUP_STATUS_CHANGED: (ids = []) => ids,
        TABLE_STATE_CHANGED: (ids = []) => ids
    }
});

describe("projection loader", () => {
    let eventStore: InMemoryEventStore;
    let snapshotStore: InMemorySnapshotStore;

    beforeEach(async () => {
        eventStore = new InMemoryEventStore();
        snapshotStore = new InMemorySnapshotStore();
        await eventStore.append([created("t1"), created("t2")]);
    });

    test("replays all events without snapshot", async () => {
        await expect(loadProjection(activeTables(), eventStore, snapshotStore))
            .resolves.toEqual({state: ["t1", "t2"], position: 2});
    });

    test("continues the latest snapshot with only the events after it", async () => {
        await takeSnapshot(activeTables(), eventStore, snapshotStore);
        await eventStore.append([createTableDeactivatedEvent("t1", "system", new Date())]);
        const readAll = jest.spyOn(eventStore, "readAll");

        const checkpoint = await loadProjection(activeTables(), eventStore, snapshotStore);

        expect(readAll).toHaveBeenCalledWith(["TABLE"], 2);
        expect(checkpoint).toEqual({state: ["t2"], position: 3});
    });

    test("ignores snapshots of another projection version", async () => {
        await takeSnapshot(activeTables(1), eventStore, snapshotStore);
        await eventStore.append([createTableDeactivatedEvent("t1", "system", new Date())]);

        await takeSnapshot(activeTables(2), eventStore, snapshotStore);
        await eventStore.append([createTableActivatedEvent("t1", "system", new Date())]);

        await expect(snapshotStore.findLatest("ACTIVE_TABLES", 1)).resolves.toMatchObject({position: 2, state: ["t1", "t2"]});
        await expect(loadProjection(activeTables(2), eventStore, snapshotStore))
            .resolves.toEqual({state: ["t2", "t1"], position: 4});
    });

    test("stores no snapshot for a projection without events", async () => {
        const empty = new InMemoryEventStore();

        await takeSnapshot(activeTables(), empty, snapshotStore);

        await expect(snapshotStore.findLatest("ACTIVE_TABLES", 1)).resolves.toBeUndefined();
    });
});
