import {fold, project, Projection} from "./projection";
import {DomainEvent} from "./event";

type CounterEvent =
    | DomainEvent<"TABLE", "OPENED", { start: number }>
    | DomainEvent<"TABLE", "INCREMENTED", { by: number }>;

const COUNTER: Projection<CounterEvent, number> = {
    OPENED: (_count, event) => event.payload.start,
    INCREMENTED: (count, event) => (count ?? 0) + event.payload.by
};

const event = <E extends CounterEvent>(streamId: string, eventType: E["eventType"], payload: E["payload"], version?: number) =>
    ({streamType: "TABLE", streamId, eventType, payload, version, createdAt: new Date(), createdBy: "test", occurredAt: new Date()}) as E;

describe("project", () => {
    test("folds the events of each stream into its own snapshot", () => {
        const snapshots = project(COUNTER, [
            event("a", "OPENED", {start: 10}, 1),
            event("b", "OPENED", {start: 1}, 1),
            event("a", "INCREMENTED", {by: 5}, 2)
        ]);

        expect(snapshots.get("a")).toEqual({state: 15, version: 2});
        expect(snapshots.get("b")).toEqual({state: 1, version: 1});
    });

    test("counts versions of events not yet stored", () => {
        const snapshots = project(COUNTER, [event("a", "OPENED", {start: 0}), event("a", "INCREMENTED", {by: 1})]);

        expect(snapshots.get("a")).toEqual({state: 1, version: 2});
    });

    test("returns no snapshot without events", () => {
        expect(project(COUNTER, []).size).toBe(0);
    });
});

describe("fold", () => {
    const stored = <E extends CounterEvent>(streamId: string, eventType: E["eventType"], payload: E["payload"], position: number) =>
        ({...event(streamId, eventType, payload), position}) as E;

    test("folds the events of all streams into one state", () => {
        const checkpoint = fold(COUNTER, [
            stored("a", "OPENED", {start: 10}, 1),
            stored("b", "INCREMENTED", {by: 2}, 2),
            stored("a", "INCREMENTED", {by: 3}, 3)
        ]);

        expect(checkpoint).toEqual({state: 15, position: 3});
    });

    test("continues a checkpoint with the events after it", () => {
        expect(fold(COUNTER, [stored("a", "INCREMENTED", {by: 1}, 8)], {state: 41, position: 7}))
            .toEqual({state: 42, position: 8});
    });

    test("keeps the checkpoint without new events", () => {
        expect(fold(COUNTER, [], {state: 41, position: 7})).toEqual({state: 41, position: 7});
    });

    test("rejects events that do not follow the checkpoint", () => {
        expect(() => fold(COUNTER, [stored("a", "INCREMENTED", {by: 1}, 7)], {state: 41, position: 7}))
            .toThrow("does not follow position 7");
        expect(() => fold(COUNTER, [event("a", "OPENED", {start: 0})])).toThrow("does not follow position 0");
    });
});
