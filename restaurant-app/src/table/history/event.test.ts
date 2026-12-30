import {toTableEvent} from "./event";
import {DomainEvent} from "../../eventstore/event";

const stored = (eventType: string, payload: unknown): DomainEvent => {
    const at = new Date("2030-01-01T10:00:00.000Z");
    return {streamType: "TABLE", streamId: "table-1", version: 2, eventType, payload, createdAt: at, createdBy: "system", occurredAt: at};
};

describe("toTableEvent", () => {
    test("normalizes the activation payloads", () => {
        expect(toTableEvent(stored("TABLE_ACTIVATED", {})).payload).toEqual({isActive: true});
        expect(toTableEvent(stored("TABLE_DEACTIVATED", {isActive: false, note: "blocked"})).payload).toEqual({isActive: false});
    });

    test("falls back to defaults for missing or invalid payload values", () => {
        expect([
            stored("TABLE_SETUP_STATUS_CHANGED", {newSetupStatus: "SET_UP"}),
            stored("TABLE_SETUP_STATUS_CHANGED", {oldSetupStatus: "FOO", newSetupStatus: 42}),
            stored("TABLE_STATE_CHANGED", {oldState: "VIP", newState: {}}),
            stored("TABLE_NAME_CHANGED", {oldName: {}, newName: 7})
        ].map(event => toTableEvent(event).payload)).toEqual([
            {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"},
            {oldSetupStatus: "UNKNOWN", newSetupStatus: "UNKNOWN"},
            {oldState: "STANDARD", newState: "STANDARD"},
            {oldName: "", newName: ""}
        ]);
    });

    test("keeps stream, version and metadata of the stored event", () => {
        expect(toTableEvent(stored("TABLE_ACTIVATED", {}))).toMatchObject({streamType: "TABLE", streamId: "table-1", version: 2, createdBy: "system"});
    });

    test("rejects unknown event types", () => {
        expect(() => toTableEvent(stored("TABLE_EXPLODED", {}))).toThrow("Unknown event type: TABLE_EXPLODED");
    });
});
