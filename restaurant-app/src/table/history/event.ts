import {TableHistoryEvent as PrismaTableHistoryEvent} from "@prisma/client";
import Table, {TableSetupStatus} from "../table";

/**
 * Events are facts about a table that already happened (past tense). They are the single source of
 * truth for tables: the TableView replays them into Table objects. Only TableService decides which
 * events are written; everything else reads.
 */
type EventBase<T extends PrismaTableHistoryEvent, P> = {
    eventType: T;
    tableId: string;
    version?: number;
    createdAt: Date;
    createdBy: string;
    occurredAt: Date;
    reason?: string;
    payload: P;
};

export type TableCreatedPayload = {
    name: string;
    shape: string;
    minCapacity: number;
    maxCapacity: number;
    communityTable: boolean;
    isActive: boolean;
    setupStatus: TableSetupStatus;
    width?: number;
    depth?: number;
    height?: number;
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
    return {tableId, createdAt: new Date(), createdBy, occurredAt, reason};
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
        setupStatus: table.setupStatus,
        width: table.width,
        depth: table.depth,
        height: table.height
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
