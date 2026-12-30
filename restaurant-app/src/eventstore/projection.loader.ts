import {DomainEvent, StreamType} from "./event";
import {EventStore} from "./event.store";
import {BEFORE_FIRST_EVENT, Checkpoint, fold, Projection} from "./projection";
import {SnapshotStore} from "./snapshot.store";

export type ProjectionDefinition<E extends DomainEvent, S> = {
    name: string;
    /** Increase whenever the handlers change: snapshots of other versions are ignored and the events replayed. */
    version: number;
    streamTypes: StreamType[];
    decode: (event: DomainEvent) => E;
    projection: Projection<E, S>;
};

export async function loadProjection<E extends DomainEvent, S>(
    definition: ProjectionDefinition<E, S>,
    eventStore: EventStore,
    snapshotStore: SnapshotStore
): Promise<Checkpoint<S>> {
    const snapshot = await snapshotStore.findLatest(definition.name, definition.version);
    const start: Checkpoint<S> = snapshot
        ? {state: snapshot.state as S, position: snapshot.position}
        : BEFORE_FIRST_EVENT;
    const events = await eventStore.readAll(definition.streamTypes, start.position);
    return fold(definition.projection, events.map(definition.decode), start);
}

export async function takeSnapshot<E extends DomainEvent, S>(
    definition: ProjectionDefinition<E, S>,
    eventStore: EventStore,
    snapshotStore: SnapshotStore
): Promise<Checkpoint<S>> {
    const checkpoint = await loadProjection(definition, eventStore, snapshotStore);
    if (checkpoint.state !== undefined) {
        await snapshotStore.save({
            projection: definition.name,
            projectionVersion: definition.version,
            position: checkpoint.position,
            state: checkpoint.state
        });
    }
    return checkpoint;
}
