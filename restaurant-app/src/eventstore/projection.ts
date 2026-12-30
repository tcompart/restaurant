import {DomainEvent} from "./event";

export type Projection<E extends DomainEvent, S> = {
    [T in E["eventType"]]: (state: S | undefined, event: Extract<E, { eventType: T }>) => S;
};

export type Snapshot<S> = {
    state: S;
    version: number;
};

export type Checkpoint<S> = {
    state: S | undefined;
    position: number;
};

export const BEFORE_FIRST_EVENT: Readonly<Checkpoint<never>> = Object.freeze({state: undefined, position: 0});

function visit<E extends DomainEvent, S>(projection: Projection<E, S>, state: S | undefined, event: E): S {
    const handler = projection[event.eventType as E["eventType"]] as (state: S | undefined, event: E) => S;
    return handler(state, event);
}

export function project<E extends DomainEvent, S>(projection: Projection<E, S>, events: E[]): Map<string, Snapshot<S>> {
    const snapshots = new Map<string, Snapshot<S>>();
    for (const event of events) {
        const current = snapshots.get(event.streamId);
        snapshots.set(event.streamId, {
            state: visit(projection, current?.state, event),
            version: event.version ?? (current?.version ?? 0) + 1
        });
    }
    return snapshots;
}

export function fold<E extends DomainEvent, S>(
    projection: Projection<E, S>,
    events: E[],
    from: Checkpoint<S> = BEFORE_FIRST_EVENT
): Checkpoint<S> {
    return events.reduce<Checkpoint<S>>((checkpoint, event) => {
        if (event.position === undefined || event.position <= checkpoint.position) {
            throw new Error(`Event ${event.eventType} of ${event.streamType} ${event.streamId} does not follow position ${checkpoint.position}`);
        }
        return {state: visit(projection, checkpoint.state, event), position: event.position};
    }, from);
}
