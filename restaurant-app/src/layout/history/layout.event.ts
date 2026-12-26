import { LayoutHistoryEvent as PrismaLayoutHistoryEvent } from "@prisma/client";
import {Rotation} from "../layout";


type EventBase<T extends PrismaLayoutHistoryEvent, P> = {
    layoutId: string;
    version?: number;
    eventType: T;
    createdAt: Date;
    createdBy: string;
    occurredAt: Date;
    reason?: string;
    payload: P;
};

export type LayoutCreatedPayload = {
    layoutId: string;
    name: string;
    isActive: boolean;
    activeFrom: Date;
    activeUntil?: Date;
};

export type LayoutCreatedEvent = EventBase<"LAYOUT_CREATED", LayoutCreatedPayload>;
export type LayoutRenamedEvent = EventBase<"LAYOUT_RENAMED", { oldName: string; newName: string }>;
export type LayoutActivatedEvent = EventBase<"LAYOUT_ACTIVATED", { isActive: true }>;
export type LayoutDeactivatedEvent = EventBase<"LAYOUT_DEACTIVATED", { isActive: false }>;

export type TablePlacedPayload = {
    tableId: string;
    zoneId: string;
    /** X coordinate of the top-left corner of the table after rotation, in centimeters, relative to the zone. */
    x: number;
    /** Y coordinate of the top-left corner of the table after rotation, in centimeters, relative to the zone. */
    y: number;
    rotation: Rotation;
};
export type TableUnplacedPayload = { tableId: string };

export type TablePlacedEvent = EventBase<"TABLE_PLACED", TablePlacedPayload>;
export type TableUnplacedEvent = EventBase<"TABLE_UNPLACED", TableUnplacedPayload>;

export type LayoutHistoryEvent =
    | LayoutCreatedEvent
    | LayoutRenamedEvent
    | LayoutActivatedEvent
    | LayoutDeactivatedEvent
    | TablePlacedEvent
    | TableUnplacedEvent;

function base(layoutId: string, createdBy: string, occurredAt: Date, reason?: string) {
    return {layoutId, createdAt: new Date(), createdBy, occurredAt, reason};
}

export function createLayoutCreatedEvent(
    layoutId: string,
    createdBy: string,
    occurredAt: Date,
    payload: LayoutCreatedPayload,
    reason?: string
): LayoutCreatedEvent {
    return {eventType: "LAYOUT_CREATED", ...base(layoutId, createdBy, occurredAt, reason), payload};
}

export function createLayoutRenamedEvent(
    layoutId: string,
    createdBy: string,
    occurredAt: Date,
    payload: { oldName: string; newName: string },
    reason?: string
): LayoutRenamedEvent {
    return {eventType: "LAYOUT_RENAMED", ...base(layoutId, createdBy, occurredAt, reason), payload};
}

export function createLayoutActivatedEvent(
    layoutId: string,
    createdBy: string,
    occurredAt: Date,
    reason?: string
): LayoutActivatedEvent {
    return {eventType: "LAYOUT_ACTIVATED", ...base(layoutId, createdBy, occurredAt, reason), payload: {isActive: true}};
}

export function createLayoutDeactivatedEvent(
    layoutId: string,
    createdBy: string,
    occurredAt: Date,
    reason?: string
): LayoutDeactivatedEvent {
    return {eventType: "LAYOUT_DEACTIVATED", ...base(layoutId, createdBy, occurredAt, reason), payload: {isActive: false}};
}

export function createTablePlacedEvent(
    layoutId: string,
    createdBy: string,
    occurredAt: Date,
    payload: TablePlacedPayload,
    reason?: string
): TablePlacedEvent {
    return {eventType: "TABLE_PLACED", ...base(layoutId, createdBy, occurredAt, reason), payload};
}

export function createTableUnplacedEvent(
    layoutId: string,
    createdBy: string,
    occurredAt: Date,
    payload: TableUnplacedPayload,
    reason?: string
): TableUnplacedEvent {
    return {eventType: "TABLE_UNPLACED", ...base(layoutId, createdBy, occurredAt, reason), payload};
}
