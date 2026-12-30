import Table, {isTableSetupStatus, TableSetupStatus} from "../table";
import {DomainEvent} from "../../eventstore/event";

/**
 * Events are facts about a table that already happened (past tense), stored in the TABLE stream of the
 * central event store with the table id as stream id. They are the single source of truth for tables:
 * the TableView replays them into Table objects. Only TableService decides which events are written;
 * everything else reads.
 */
type EventBase<T extends string, P> = DomainEvent<"TABLE", T, P>;

export type TableCreatedPayload = {
    name: string;
    shape: string;
    minCapacity: number;
    maxCapacity: number;
    communityTable: boolean;
    isActive: boolean;
    setupStatus: TableSetupStatus;
};

export type TableState = "STANDARD" | "COMMUNITY";

export type TableCreatedEvent = EventBase<"TABLE_CREATED", TableCreatedPayload>;
export type TableActivatedEvent = EventBase<"TABLE_ACTIVATED", { isActive: true }>;
export type TableDeactivatedEvent = EventBase<"TABLE_DEACTIVATED", { isActive: false }>;
export type TableSetupStatusChangedEvent = EventBase<"TABLE_SETUP_STATUS_CHANGED", {
    oldSetupStatus: TableSetupStatus;
    newSetupStatus: TableSetupStatus;
}>;
export type TableStateChangedEvent = EventBase<"TABLE_STATE_CHANGED", {
    oldState: TableState;
    newState: TableState;
}>;
export type TableNameChangedEvent = EventBase<"TABLE_NAME_CHANGED", {
    oldName: string;
    newName: string;
}>;

export type TableHistoryEvent =
    | TableCreatedEvent
    | TableActivatedEvent
    | TableDeactivatedEvent
    | TableNameChangedEvent
    | TableSetupStatusChangedEvent
    | TableStateChangedEvent;

const TABLE_STATES: ReadonlySet<string> = new Set<TableState>(["STANDARD", "COMMUNITY"]);

export function isTableState(value: unknown): value is TableState {
    return typeof value === "string" && TABLE_STATES.has(value);
}

export function toTableState(isCommunityTable: boolean): TableState {
    return isCommunityTable ? "COMMUNITY" : "STANDARD";
}

function base(tableId: string, createdBy: string, occurredAt: Date, reason?: string) {
    return {streamType: "TABLE" as const, streamId: tableId, createdAt: new Date(), createdBy, occurredAt, reason};
}

export function createTableCreatedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    payload: TableCreatedPayload,
    reason?: string,
): TableCreatedEvent {
    return {eventType: "TABLE_CREATED", ...base(tableId, createdBy, occurredAt, reason), payload};
}

/** Builds the TABLE_CREATED event that captures the complete initial state of the given table. */
export function createTableCreatedEventFrom(table: Table, createdBy: string, reason?: string): TableCreatedEvent {
    return createTableCreatedEvent(table.id, createdBy, new Date(), {
        name: table.name,
        shape: table.shape,
        minCapacity: table.minCapacity,
        maxCapacity: table.maxCapacity,
        communityTable: table.isCommunityTable,
        isActive: table.isActive,
        setupStatus: table.setupStatus
    }, reason);
}

export function createTableNameChangedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    payload: { oldName: string; newName: string },
    reason?: string
): TableNameChangedEvent {
    return {eventType: "TABLE_NAME_CHANGED", ...base(tableId, createdBy, occurredAt, reason), payload};
}

export function createTableActivatedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    reason?: string
): TableActivatedEvent {
    return {eventType: "TABLE_ACTIVATED", ...base(tableId, createdBy, occurredAt, reason), payload: {isActive: true}};
}

export function createTableDeactivatedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    reason?: string
): TableDeactivatedEvent {
    return {eventType: "TABLE_DEACTIVATED", ...base(tableId, createdBy, occurredAt, reason), payload: {isActive: false}};
}

export function createTableSetupStatusChangedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    payload: { oldSetupStatus: TableSetupStatus; newSetupStatus: TableSetupStatus },
    reason?: string
): TableSetupStatusChangedEvent {
    return {eventType: "TABLE_SETUP_STATUS_CHANGED", ...base(tableId, createdBy, occurredAt, reason), payload};
}

export function createTableStateChangedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    payload: { oldState: TableState; newState: TableState },
    reason?: string
): TableStateChangedEvent {
    return {eventType: "TABLE_STATE_CHANGED", ...base(tableId, createdBy, occurredAt, reason), payload};
}

function textOrDefault(value: unknown, fallback: string): string {
    return typeof value === "string" ? value : fallback;
}

function setupStatusOrDefault(value: unknown, fallback: TableSetupStatus): TableSetupStatus {
    return isTableSetupStatus(value) ? value : fallback;
}

function stateOrDefault(value: unknown, fallback: TableState): TableState {
    return isTableState(value) ? value : fallback;
}

/** Reads a stored event of the TABLE stream back as table event; tolerates payloads of former schema versions. */
export function toTableEvent(event: DomainEvent): TableHistoryEvent {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const common = {...event, streamType: "TABLE" as const};
    switch (event.eventType) {
        case "TABLE_CREATED":
            return {...common, eventType: "TABLE_CREATED", payload: payload as TableCreatedPayload};
        case "TABLE_ACTIVATED":
            return {...common, eventType: "TABLE_ACTIVATED", payload: {isActive: true}};
        case "TABLE_DEACTIVATED":
            return {...common, eventType: "TABLE_DEACTIVATED", payload: {isActive: false}};
        case "TABLE_SETUP_STATUS_CHANGED":
            return {
                ...common, eventType: "TABLE_SETUP_STATUS_CHANGED", payload: {
                    oldSetupStatus: setupStatusOrDefault(payload.oldSetupStatus, "UNKNOWN"),
                    newSetupStatus: setupStatusOrDefault(payload.newSetupStatus, "UNKNOWN")
                }
            };
        case "TABLE_STATE_CHANGED":
            return {
                ...common, eventType: "TABLE_STATE_CHANGED", payload: {
                    oldState: stateOrDefault(payload.oldState, "STANDARD"),
                    newState: stateOrDefault(payload.newState, "STANDARD")
                }
            };
        case "TABLE_NAME_CHANGED":
            return {
                ...common, eventType: "TABLE_NAME_CHANGED", payload: {
                    oldName: textOrDefault(payload.oldName, ""),
                    newName: textOrDefault(payload.newName, "")
                }
            };
        default:
            throw new Error(`Unknown event type: ${event.eventType}`);
    }
}
