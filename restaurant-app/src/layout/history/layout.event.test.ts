import {
    createLayoutActivatedEvent,
    createLayoutCreatedEvent,
    createLayoutDeactivatedEvent,
    createLayoutRenamedEvent,
    LayoutCreatedPayload,
    createTablePlacedEvent,
    createTableUnplacedEvent
} from "./layout.event";

describe("layout.event", () => {
    const layoutId = "layout-1";
    const createdBy = "staff-1";
    const occurredAt = new Date("2030-01-01T10:00:00.000Z");
    const createdAt = new Date("2030-01-01T09:00:00.000Z");

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(createdAt);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe("createLayoutCreatedEvent", () => {
        const payload: LayoutCreatedPayload = {
            layoutId,
            name: "Wochenende",
            isActive: true,
            activeFrom: new Date("2030-01-04T00:00:00.000Z"),
            activeUntil: new Date("2030-01-06T00:00:00.000Z")
        };

        it("creates a LAYOUT_CREATED event with all base fields, payload and reason", () => {
            const event = createLayoutCreatedEvent(layoutId, createdBy, occurredAt, payload, "Neues Layout");

            expect(event).toEqual({
                layoutId,
                eventType: "LAYOUT_CREATED",
                createdAt,
                createdBy,
                occurredAt,
                reason: "Neues Layout",
                payload
            });
        });

        it("creates a LAYOUT_CREATED event without optional activeUntil and reason", () => {
            const {activeUntil, ...withoutActiveUntil} = payload;

            const event = createLayoutCreatedEvent(layoutId, createdBy, occurredAt, withoutActiveUntil);

            expect(event).toEqual({
                layoutId,
                eventType: "LAYOUT_CREATED",
                createdAt,
                createdBy,
                occurredAt,
                reason: undefined,
                payload: withoutActiveUntil
            });
            expect(event.reason).toBeUndefined();
            expect(event.payload.activeUntil).toBeUndefined();
        });
    });

    describe("createLayoutRenamedEvent", () => {
        const payload = {oldName: "Wochenende", newName: "Silvester"};

        it("creates a LAYOUT_RENAMED event with all base fields, payload and reason", () => {
            const event = createLayoutRenamedEvent(layoutId, createdBy, occurredAt, payload, "Umbenennung");

            expect(event).toEqual({
                layoutId,
                eventType: "LAYOUT_RENAMED",
                createdAt,
                createdBy,
                occurredAt,
                reason: "Umbenennung",
                payload
            });
        });

        it("creates a LAYOUT_RENAMED event without optional reason", () => {
            const event = createLayoutRenamedEvent(layoutId, createdBy, occurredAt, payload);

            expect(event.eventType).toBe("LAYOUT_RENAMED");
            expect(event.payload).toEqual(payload);
            expect(event.reason).toBeUndefined();
        });
    });

    describe("createLayoutActivatedEvent", () => {
        it("creates a LAYOUT_ACTIVATED event with isActive true and reason", () => {
            const event = createLayoutActivatedEvent(layoutId, createdBy, occurredAt, "Aktivierung");

            expect(event).toEqual({
                layoutId,
                eventType: "LAYOUT_ACTIVATED",
                createdAt,
                createdBy,
                occurredAt,
                reason: "Aktivierung",
                payload: {isActive: true}
            });
        });

        it("creates a LAYOUT_ACTIVATED event without optional reason", () => {
            const event = createLayoutActivatedEvent(layoutId, createdBy, occurredAt);

            expect(event.layoutId).toBe(layoutId);
            expect(event.eventType).toBe("LAYOUT_ACTIVATED");
            expect(event.payload).toEqual({isActive: true});
            expect(event.reason).toBeUndefined();
        });
    });

    describe("createLayoutDeactivatedEvent", () => {
        it("creates a LAYOUT_DEACTIVATED event with isActive false and reason", () => {
            const event = createLayoutDeactivatedEvent(layoutId, createdBy, occurredAt, "Archiviert");

            expect(event).toEqual({
                layoutId,
                eventType: "LAYOUT_DEACTIVATED",
                createdAt,
                createdBy,
                occurredAt,
                reason: "Archiviert",
                payload: {isActive: false}
            });
        });

        it("creates a LAYOUT_DEACTIVATED event without optional reason", () => {
            const event = createLayoutDeactivatedEvent(layoutId, createdBy, occurredAt);

            expect(event.layoutId).toBe(layoutId);
            expect(event.eventType).toBe("LAYOUT_DEACTIVATED");
            expect(event.payload).toEqual({isActive: false});
            expect(event.reason).toBeUndefined();
        });
    });

    it("sets createdAt to the current time and keeps occurredAt separate", () => {
        const event = createLayoutActivatedEvent(layoutId, createdBy, occurredAt);

        expect(event.createdAt).toEqual(createdAt);
        expect(event.occurredAt).toBe(occurredAt);
        expect(event.version).toBeUndefined();
    });
});

describe("layout.event table placements", () => {
    const layoutId = "layout-1";
    const createdBy = "staff-1";
    const occurredAt = new Date("2030-01-01T10:00:00.000Z");
    const createdAt = new Date("2030-01-01T09:00:00.000Z");

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(createdAt);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it("creates a TABLE_PLACED event with all base fields, placement payload and reason", () => {
        const payload = {tableId: "table-1", zoneId: "zone-1", x: 120, y: 200, rotation: 90 as const};

        const event = createTablePlacedEvent(layoutId, createdBy, occurredAt, payload, "Umstellen");

        expect(event).toEqual({
            layoutId,
            eventType: "TABLE_PLACED",
            createdAt,
            createdBy,
            occurredAt,
            reason: "Umstellen",
            payload
        });
    });

    it("creates a TABLE_PLACED event without optional reason", () => {
        const event = createTablePlacedEvent(layoutId, createdBy, occurredAt, {
            tableId: "table-1", zoneId: "zone-1", x: 0, y: 0, rotation: 0
        });

        expect(event.eventType).toBe("TABLE_PLACED");
        expect(event.reason).toBeUndefined();
    });

    it("creates a TABLE_UNPLACED event with and without optional reason", () => {
        expect(createTableUnplacedEvent(layoutId, createdBy, occurredAt, {tableId: "table-1"}, "Entfernen")).toEqual({
            layoutId,
            eventType: "TABLE_UNPLACED",
            createdAt,
            createdBy,
            occurredAt,
            reason: "Entfernen",
            payload: {tableId: "table-1"}
        });
        expect(createTableUnplacedEvent(layoutId, createdBy, occurredAt, {tableId: "table-1"}).reason).toBeUndefined();
    });
});
