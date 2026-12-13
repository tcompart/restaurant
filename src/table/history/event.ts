import {
    TableHistoryEvent as PrismaTableHistoryEvent,
    TableHistoryReasonCode,
    TableSetupStatus
} from "@prisma/client";

export type TableHistoryEventBase = {
    eventType: PrismaTableHistoryEvent;
    tableId: string;
    version?: number;
    createdAt: Date;
    createdBy: string;
    occurredAt: Date;
    reasonCode: TableHistoryReasonCode;
    payload: Record<string, unknown>;
};

export type TableStatusInitializedEvent = TableHistoryEventBase & {
    eventType: "TABLE_STATUS_INITIALIZED";
};

export type TableActivatedEvent = TableHistoryEventBase & {
    eventType: "TABLE_ACTIVATED";
};

export type TableDeactivatedEvent = TableHistoryEventBase & {
    eventType: "TABLE_DEACTIVATED";
};

export type TableSetupStatusChangedEvent = TableHistoryEventBase & {
    eventType: "TABLE_SETUP_STATUS_CHANGED";
    payload: {
        oldSetupStatus: TableSetupStatus;
        newSetupStatus: TableSetupStatus;
    };
};

export type TableHistoryEvent =
    | TableStatusInitializedEvent
    | TableActivatedEvent
    | TableDeactivatedEvent
    | TableSetupStatusChangedEvent;

export function createTableStatusInitializedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    reasonCode: TableHistoryReasonCode = "UNKNOWN"
): TableStatusInitializedEvent {
    return {
        eventType: "TABLE_STATUS_INITIALIZED",
        tableId,
        createdAt: new Date(),
        createdBy,
        occurredAt,
        reasonCode,
        payload: {}
    };
}

export function createTableActivatedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    reasonCode: TableHistoryReasonCode = "MANUAL_UPDATE"
): TableActivatedEvent {
    return {
        eventType: "TABLE_ACTIVATED",
        tableId,
        createdAt: new Date(),
        createdBy,
        occurredAt,
        reasonCode,
        payload: {isActive: true}
    };
}

export function createTableDeactivatedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    reasonCode: TableHistoryReasonCode
): TableDeactivatedEvent {
    return {
        eventType: "TABLE_DEACTIVATED",
        tableId,
        createdAt: new Date(),
        createdBy,
        occurredAt,
        reasonCode,
        payload: {isActive: false}
    };
}

export function createTableSetupStatusChangedEvent(
    tableId: string,
    createdBy: string,
    occurredAt: Date,
    payload: {oldSetupStatus: TableSetupStatus; newSetupStatus: TableSetupStatus},
    reasonCode: TableHistoryReasonCode
): TableSetupStatusChangedEvent {
    return {
        eventType: "TABLE_SETUP_STATUS_CHANGED",
        tableId,
        createdAt: new Date(),
        createdBy,
        occurredAt,
        reasonCode,
        payload
    };
}
