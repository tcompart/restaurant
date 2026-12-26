import {Prisma, PrismaClient, LayoutHistory} from "@prisma/client";
import {LayoutCreatedPayload, LayoutHistoryEvent, TablePlacedPayload} from "./layout.event";
import {isRotation} from "../layout";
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

function textOrDefault(value: unknown, fallback: string): string {
    return typeof value === "string" ? value : fallback;
}

function booleanOrDefault(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

/**
 * JSON payloads store `Date` values as ISO strings. Converts ISO strings (or `Date` instances)
 * back into valid `Date` objects; returns `undefined` for missing or invalid values.
 */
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
    const activeFrom = toDateOrUndefined(payload.activeFrom);
    const activeUntil = toDateOrUndefined(payload.activeUntil);
    return {
        layoutId: textOrDefault(payload.layoutId, layoutId),
        name: textOrDefault(payload.name, ""),
        isActive: booleanOrDefault(payload.isActive, true),
        activeFrom: activeFrom ?? new Date(0),
        ...(activeUntil ? {activeUntil} : {})
    };
}

function coordinateOrDefault(value: unknown, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function toPlacedPayload(payload: Record<string, unknown>): TablePlacedPayload {
    return {
        tableId: textOrDefault(payload.tableId, ""),
        zoneId: textOrDefault(payload.zoneId, ""),
        x: coordinateOrDefault(payload.x, 0),
        y: coordinateOrDefault(payload.y, 0),
        rotation: isRotation(payload.rotation) ? payload.rotation : 0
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
                    oldName: textOrDefault(payload.oldName, ""),
                    newName: textOrDefault(payload.newName, "")
                }
            };
        case "LAYOUT_ACTIVATED":
            return {...common, eventType: "LAYOUT_ACTIVATED", payload: {isActive: true}};
        case "LAYOUT_DEACTIVATED":
            return {...common, eventType: "LAYOUT_DEACTIVATED", payload: {isActive: false}};
        case "TABLE_PLACED":
            return {...common, eventType: "TABLE_PLACED", payload: toPlacedPayload(payload)};
        case "TABLE_UNPLACED":
            return {...common, eventType: "TABLE_UNPLACED", payload: {tableId: textOrDefault(payload.tableId, "")}};
        default:
            throw new Error(`Unknown layout event type: ${row.eventType}`);
    }
}
