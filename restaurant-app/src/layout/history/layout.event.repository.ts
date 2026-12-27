import {Prisma, PrismaClient, LayoutHistory} from "@prisma/client";
import {LayoutCreatedPayload, LayoutHistoryEvent, TablePlacedPayload} from "./layout.event";
import {isRotation, Rotation} from "../layout";
import {createPrismaClient} from "../../prisma/client";
import {LayoutConcurrencyError, LayoutNotFoundError} from "../../error/errorHandling";

export interface LayoutEventStore {
    getEventsById(layoutId: string): Promise<LayoutHistoryEvent[]>;

    getEvents(): Promise<LayoutHistoryEvent[]>;

    append(events: LayoutHistoryEvent[], expectedVersion?: number): Promise<LayoutHistoryEvent[]>;

    /**
     * Runs `work` while holding row-level locks (`SELECT ... FOR UPDATE`) on all referenced layouts
     * in deterministic ascending `layoutId` order to prevent cross-entity races and deadlocks.
     */
    withLockedLayouts<T>(layoutIds: string[], work: (store: LayoutEventStore) => Promise<T>): Promise<T>;
}

function assertCorrectOrder(event: LayoutHistoryEvent, currentVersion: number): void {
    if (event.eventType === "LAYOUT_CREATED" && currentVersion > 0) {
        throw new Error(`Layout ${event.layoutId} already exists`);
    }
    if (event.eventType !== "LAYOUT_CREATED" && currentVersion === 0) {
        throw new LayoutNotFoundError(event.layoutId);
    }
}

function assertExpectedVersion(layoutId: string, currentVersion: number, expectedVersion?: number): void {
    if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
        throw new LayoutConcurrencyError(layoutId);
    }
}

function isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function sortedUnique(ids: string[]): string[] {
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

export class InMemoryLayoutEventStore implements LayoutEventStore {
    private events: LayoutHistoryEvent[] = [];
    private lockChain: Promise<void> = Promise.resolve();

    async append(events: LayoutHistoryEvent[], expectedVersion?: number): Promise<LayoutHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        const versions = new Map<string, number>();
        const staged = events.map(event => {
            const current = versions.get(event.layoutId) ?? this.verifiedCurrentVersion(event.layoutId, expectedVersion);
            assertCorrectOrder(event, current);
            const version = event.version ?? current + 1;
            versions.set(event.layoutId, version);
            return {...event, version};
        });
        this.events = [...this.events, ...staged];
        return staged;
    }

    async getEventsById(layoutId: string): Promise<LayoutHistoryEvent[]> {
        return this.events.filter(event => event.layoutId === layoutId);
    }

    async getEvents(): Promise<LayoutHistoryEvent[]> {
        return [...this.events];
    }

    async withLockedLayouts<T>(_layoutIds: string[], work: (store: LayoutEventStore) => Promise<T>): Promise<T> {
        const previous = this.lockChain;
        let release!: () => void;
        this.lockChain = new Promise<void>(resolve => {
            release = resolve;
        });
        await previous;
        try {
            return await work(this);
        } finally {
            release();
        }
    }

    private verifiedCurrentVersion(layoutId: string, expectedVersion?: number): number {
        const current = this.currentVersion(layoutId);
        assertExpectedVersion(layoutId, current, expectedVersion);
        return current;
    }

    private currentVersion(layoutId: string): number {
        return this.events
            .filter(event => event.layoutId === layoutId)
            .reduce((max, event) => Math.max(max, event.version ?? 0), 0);
    }
}

type PrismaExecutor = Pick<PrismaClient, "layout" | "layoutHistory">;

class TransactionLayoutEventStore implements LayoutEventStore {
    constructor(private readonly tx: PrismaExecutor) {}

    async append(events: LayoutHistoryEvent[], expectedVersion?: number): Promise<LayoutHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        const versions = new Map<string, number>();
        const saved: LayoutHistoryEvent[] = [];
        for (const event of events) {
            const current = versions.get(event.layoutId) ?? await this.verifiedCurrentVersion(event.layoutId, expectedVersion);
            assertCorrectOrder(event, current);
            const version = event.version ?? current + 1;
            await this.write(event, version);
            versions.set(event.layoutId, version);
            saved.push({...event, version});
        }
        return saved;
    }

    async getEventsById(layoutId: string): Promise<LayoutHistoryEvent[]> {
        const rows = await this.tx.layoutHistory.findMany({
            where: {layoutId},
            orderBy: {version: "asc"}
        });
        return rows.map(toDomainLayoutEvent);
    }

    async getEvents(): Promise<LayoutHistoryEvent[]> {
        const rows = await this.tx.layoutHistory.findMany({
            orderBy: [{version: "asc"}, {createdAt: "asc"}]
        });
        return rows.map(toDomainLayoutEvent);
    }

    async withLockedLayouts<T>(_layoutIds: string[], work: (store: LayoutEventStore) => Promise<T>): Promise<T> {
        return work(this);
    }

    private async write(event: LayoutHistoryEvent, version: number): Promise<void> {
        if (event.eventType === "LAYOUT_CREATED") {
            await this.tx.layout.upsert({where: {id: event.layoutId}, create: {id: event.layoutId}, update: {}});
        }
        try {
            await this.tx.layoutHistory.create({
                data: {
                    eventType: event.eventType,
                    payload: event.payload as Prisma.InputJsonValue,
                    layoutId: event.layoutId,
                    version,
                    createdAt: event.createdAt,
                    createdBy: event.createdBy,
                    occurredAt: event.occurredAt,
                    reason: event.reason
                }
            });
        } catch (error) {
            throw isUniqueViolation(error) ? new LayoutConcurrencyError(event.layoutId) : error;
        }
    }

    private async verifiedCurrentVersion(layoutId: string, expectedVersion?: number): Promise<number> {
        const last = await this.tx.layoutHistory.findFirst({
            where: {layoutId},
            orderBy: {version: "desc"},
            select: {version: true}
        });
        const current = last?.version ?? 0;
        assertExpectedVersion(layoutId, current, expectedVersion);
        return current;
    }
}

export class DatabaseLayoutEventRepository implements LayoutEventStore {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {}

    async append(events: LayoutHistoryEvent[], expectedVersion?: number): Promise<LayoutHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        return this.prisma.$transaction(tx => new TransactionLayoutEventStore(tx).append(events, expectedVersion));
    }

    async getEventsById(layoutId: string): Promise<LayoutHistoryEvent[]> {
        return new TransactionLayoutEventStore(this.prisma).getEventsById(layoutId);
    }

    async getEvents(): Promise<LayoutHistoryEvent[]> {
        return new TransactionLayoutEventStore(this.prisma).getEvents();
    }

    async withLockedLayouts<T>(layoutIds: string[], work: (store: LayoutEventStore) => Promise<T>): Promise<T> {
        const orderedIds = sortedUnique(layoutIds);
        return this.prisma.$transaction(async tx => {
            if (orderedIds.length > 0) {
                await tx.$queryRaw(Prisma.sql`
                    SELECT "id" FROM "public"."Layout"
                    WHERE "id" IN (${Prisma.join(orderedIds)})
                    ORDER BY "id" ASC
                    FOR UPDATE
                `);
            }
            return work(new TransactionLayoutEventStore(tx));
        });
    }
}

type LayoutHistoryRow = Pick<LayoutHistory,
    "eventType" | "layoutId" | "version" | "createdAt" | "createdBy" | "occurredAt" | "reason"> & {
    payload: Prisma.JsonValue | null;
};

function invalidField(eventType: string, layoutId: string, field: string, expectation: string): Error {
    return new Error("Invalid " + eventType + " event for layout " + layoutId + ": " + field + " " + expectation);
}

function requireText(value: unknown, eventType: string, layoutId: string, field: string): string {
    if (typeof value !== "string" || value.trim() === "") {
        throw invalidField(eventType, layoutId, field, "must be a non-blank string");
    }
    return value;
}

function requireBoolean(value: unknown, eventType: string, layoutId: string, field: string): boolean {
    if (typeof value !== "boolean") {
        throw invalidField(eventType, layoutId, field, "must be a boolean");
    }
    return value;
}

function requireDate(value: unknown, eventType: string, layoutId: string, field: string): Date {
    const date = toDateOrUndefined(value);
    if (!date) {
        throw invalidField(eventType, layoutId, field, "must be a valid date");
    }
    return date;
}

/** Optional dates may be absent or null; any other value must be a valid date. */
export function optionalDate(value: unknown, eventType: string, layoutId: string, field: string): Date | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }
    return requireDate(value, eventType, layoutId, field);
}

function requireCoordinate(value: unknown, layoutId: string, field: string): number {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        throw invalidField("TABLE_PLACED", layoutId, field, "must be a finite number");
    }
    return value;
}

function requireRotation(value: unknown, layoutId: string): Rotation {
    if (!isRotation(value)) {
        throw invalidField("TABLE_PLACED", layoutId, "rotation", "must be one of 0, 90, 180 or 270");
    }
    return value;
}

export function toDateOrUndefined(value: unknown): Date | undefined {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? undefined : new Date(value);
    }
    if (typeof value === "string" || typeof value === "number") {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? undefined : date;
    }
    return undefined;
}

function toCreatedPayload(layoutId: string, payload: Record<string, unknown>): LayoutCreatedPayload {
    const activeUntil = optionalDate(payload.activeUntil, "LAYOUT_CREATED", layoutId, "activeUntil");
    return {
        layoutId: payload.layoutId === undefined ? layoutId : requireText(payload.layoutId, "LAYOUT_CREATED", layoutId, "layoutId"),
        name: requireText(payload.name, "LAYOUT_CREATED", layoutId, "name"),
        isActive: requireBoolean(payload.isActive, "LAYOUT_CREATED", layoutId, "isActive"),
        activeFrom: requireDate(payload.activeFrom, "LAYOUT_CREATED", layoutId, "activeFrom"),
        ...(activeUntil ? {activeUntil} : {})
    };
}

function toPlacedPayload(layoutId: string, payload: Record<string, unknown>): TablePlacedPayload {
    return {
        tableId: requireText(payload.tableId, "TABLE_PLACED", layoutId, "tableId"),
        zoneId: requireText(payload.zoneId, "TABLE_PLACED", layoutId, "zoneId"),
        x: requireCoordinate(payload.x, layoutId, "x"),
        y: requireCoordinate(payload.y, layoutId, "y"),
        rotation: requireRotation(payload.rotation, layoutId)
    };
}

export function toDomainLayoutEvent(row: LayoutHistoryRow): LayoutHistoryEvent {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const common = {
        layoutId: row.layoutId,
        version: row.version,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        occurredAt: row.occurredAt,
        reason: row.reason ?? undefined
    };
    switch (row.eventType) {
        case "LAYOUT_CREATED":
            return {...common, eventType: "LAYOUT_CREATED", payload: toCreatedPayload(row.layoutId, payload)};
        case "LAYOUT_RENAMED":
            return {
                ...common,
                eventType: "LAYOUT_RENAMED",
                payload: {
                    oldName: requireText(payload.oldName, "LAYOUT_RENAMED", row.layoutId, "oldName"),
                    newName: requireText(payload.newName, "LAYOUT_RENAMED", row.layoutId, "newName")
                }
            };
        case "LAYOUT_ACTIVATED":
            return {...common, eventType: "LAYOUT_ACTIVATED", payload: {isActive: true}};
        case "LAYOUT_DEACTIVATED":
            return {...common, eventType: "LAYOUT_DEACTIVATED", payload: {isActive: false}};
        case "TABLE_PLACED":
            return {...common, eventType: "TABLE_PLACED", payload: toPlacedPayload(row.layoutId, payload)};
        case "TABLE_UNPLACED":
            return {...common, eventType: "TABLE_UNPLACED", payload: {tableId: requireText(payload.tableId, "TABLE_UNPLACED", row.layoutId, "tableId")}};
        default:
            throw new Error(`Unknown layout event type: ${row.eventType}`);
    }
}
