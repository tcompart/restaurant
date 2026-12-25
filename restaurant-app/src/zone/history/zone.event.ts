import {ZoneHistoryEvent as PrismaZoneHistoryEvent} from "@prisma/client";

type EventBase<T extends PrismaZoneHistoryEvent, P> = {
    zoneId: string;
    version?: number;
    eventType: T;
    createdAt: Date;
    createdBy: string;
    occurredAt: Date;
    reason?: string;
    payload: P;
};

export type ZoneCreatedPayload = {
    name: string;
    width: number;
    depth: number;
    isActive: boolean;
};

export type ZoneCreatedEvent = EventBase<"ZONE_CREATED", ZoneCreatedPayload>;
export type ZoneRenamedEvent = EventBase<"ZONE_RENAMED", { oldName: string; newName: string }>;
export type ZoneResizedEvent = EventBase<"ZONE_RESIZED", {
    oldWidth: number;
    oldDepth: number;
    newWidth: number;
    newDepth: number;
}>;
export type ZoneActivatedEvent = EventBase<"ZONE_ACTIVATED", { isActive: true }>;
export type ZoneDeactivatedEvent = EventBase<"ZONE_DEACTIVATED", { isActive: false }>;

export type ZoneHistoryEvent =
    | ZoneCreatedEvent
    | ZoneRenamedEvent
    | ZoneResizedEvent
    | ZoneActivatedEvent
    | ZoneDeactivatedEvent;

function base(zoneId: string, createdBy: string, occurredAt: Date, reason?: string) {
    return {zoneId, createdAt: new Date(), createdBy, occurredAt, reason};
}

export function createZoneCreatedEvent(
    zoneId: string,
    createdBy: string,
    occurredAt: Date,
    payload: ZoneCreatedPayload,
    reason?: string
): ZoneCreatedEvent {
    return {eventType: "ZONE_CREATED", ...base(zoneId, createdBy, occurredAt, reason), payload};
}

export function createZoneRenamedEvent(
    zoneId: string,
    createdBy: string,
    occurredAt: Date,
    payload: { oldName: string; newName: string },
    reason?: string
): ZoneRenamedEvent {
    return {eventType: "ZONE_RENAMED", ...base(zoneId, createdBy, occurredAt, reason), payload};
}

export function createZoneResizedEvent(
    zoneId: string,
    createdBy: string,
    occurredAt: Date,
    payload: { oldWidth: number; oldDepth: number; newWidth: number; newDepth: number },
    reason?: string
): ZoneResizedEvent {
    return {eventType: "ZONE_RESIZED", ...base(zoneId, createdBy, occurredAt, reason), payload};
}

export function createZoneActivatedEvent(
    zoneId: string,
    createdBy: string,
    occurredAt: Date,
    reason?: string
): ZoneActivatedEvent {
    return {eventType: "ZONE_ACTIVATED", ...base(zoneId, createdBy, occurredAt, reason), payload: {isActive: true}};
}

export function createZoneDeactivatedEvent(
    zoneId: string,
    createdBy: string,
    occurredAt: Date,
    reason?: string
): ZoneDeactivatedEvent {
    return {eventType: "ZONE_DEACTIVATED", ...base(zoneId, createdBy, occurredAt, reason), payload: {isActive: false}};
}
