import {Prisma, PrismaClient, ZoneHistory} from "@prisma/client";
import {ZoneCreatedPayload, ZoneHistoryEvent} from "./zone.event";
import {createPrismaClient} from "../../prisma/client";
import {ZoneConcurrencyError, ZoneNotFoundError} from "../../error/errorHandling";

export interface ZoneEventStore {
    getEventsById(zoneId: string): Promise<ZoneHistoryEvent[]>;

    getEvents(): Promise<ZoneHistoryEvent[]>;

    append(events: ZoneHistoryEvent[], expectedVersion?: number): Promise<ZoneHistoryEvent[]>;

    /**
     * Runs `work` while holding row-level locks (`SELECT ... FOR UPDATE`) on all referenced zones
     * in deterministic ascending `zoneId` order to prevent cross-entity races and deadlocks.
     */
    withLockedZones<T>(zoneIds: string[], work: (store: ZoneEventStore) => Promise<T>): Promise<T>;
}

function assertCorrectOrder(event: ZoneHistoryEvent, currentVersion: number): void {
    if (event.eventType === "ZONE_CREATED" && currentVersion > 0) {
        throw new Error(`Zone ${event.zoneId} already exists`);
    }
    if (event.eventType !== "ZONE_CREATED" && currentVersion === 0) {
        throw new ZoneNotFoundError(event.zoneId);
    }
}

function assertExpectedVersion(zoneId: string, currentVersion: number, expectedVersion?: number): void {
    if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
        throw new ZoneConcurrencyError(zoneId);
    }
}

function isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function sortedUnique(ids: string[]): string[] {
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

export class InMemoryZoneEventStore implements ZoneEventStore {
    private events: ZoneHistoryEvent[] = [];
    private lockChain: Promise<void> = Promise.resolve();

    async append(events: ZoneHistoryEvent[], expectedVersion?: number): Promise<ZoneHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        const versions = new Map<string, number>();
        const staged = events.map(event => {
            const current = versions.get(event.zoneId) ?? this.verifiedCurrentVersion(event.zoneId, expectedVersion);
            assertCorrectOrder(event, current);
            const version = event.version ?? current + 1;
            versions.set(event.zoneId, version);
            return {...event, version};
        });
        this.events = [...this.events, ...staged];
        return staged;
    }

    async getEventsById(zoneId: string): Promise<ZoneHistoryEvent[]> {
        return this.events.filter(event => event.zoneId === zoneId);
    }

    async getEvents(): Promise<ZoneHistoryEvent[]> {
        return [...this.events];
    }

    async withLockedZones<T>(_zoneIds: string[], work: (store: ZoneEventStore) => Promise<T>): Promise<T> {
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

    private verifiedCurrentVersion(zoneId: string, expectedVersion?: number): number {
        const current = this.currentVersion(zoneId);
        assertExpectedVersion(zoneId, current, expectedVersion);
        return current;
    }

    private currentVersion(zoneId: string): number {
        return this.events
            .filter(event => event.zoneId === zoneId)
            .reduce((max, event) => Math.max(max, event.version ?? 0), 0);
    }
}

type PrismaExecutor = Pick<PrismaClient, "zone" | "zoneHistory">;

class TransactionZoneEventStore implements ZoneEventStore {
    constructor(private readonly tx: PrismaExecutor) {}

    async append(events: ZoneHistoryEvent[], expectedVersion?: number): Promise<ZoneHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        const versions = new Map<string, number>();
        const saved: ZoneHistoryEvent[] = [];
        for (const event of events) {
            const current = versions.get(event.zoneId) ?? await this.verifiedCurrentVersion(event.zoneId, expectedVersion);
            assertCorrectOrder(event, current);
            const version = event.version ?? current + 1;
            await this.write(event, version);
            versions.set(event.zoneId, version);
            saved.push({...event, version});
        }
        return saved;
    }

    async getEventsById(zoneId: string): Promise<ZoneHistoryEvent[]> {
        const rows = await this.tx.zoneHistory.findMany({
            where: {zoneId},
            orderBy: {version: "asc"}
        });
        return rows.map(toDomainZoneEvent);
    }

    async getEvents(): Promise<ZoneHistoryEvent[]> {
        const rows = await this.tx.zoneHistory.findMany({
            orderBy: [{version: "asc"}, {createdAt: "asc"}]
        });
        return rows.map(toDomainZoneEvent);
    }

    async withLockedZones<T>(_zoneIds: string[], work: (store: ZoneEventStore) => Promise<T>): Promise<T> {
        return work(this);
    }

    private async write(event: ZoneHistoryEvent, version: number): Promise<void> {
        if (event.eventType === "ZONE_CREATED") {
            await this.tx.zone.upsert({where: {id: event.zoneId}, create: {id: event.zoneId}, update: {}});
        }
        try {
            await this.tx.zoneHistory.create({
                data: {
                    eventType: event.eventType,
                    payload: event.payload as Prisma.InputJsonValue,
                    zoneId: event.zoneId,
                    version,
                    createdAt: event.createdAt,
                    createdBy: event.createdBy,
                    occurredAt: event.occurredAt,
                    reason: event.reason
                }
            });
        } catch (error) {
            throw isUniqueViolation(error) ? new ZoneConcurrencyError(event.zoneId) : error;
        }
    }

    private async verifiedCurrentVersion(zoneId: string, expectedVersion?: number): Promise<number> {
        const last = await this.tx.zoneHistory.findFirst({
            where: {zoneId},
            orderBy: {version: "desc"},
            select: {version: true}
        });
        const current = last?.version ?? 0;
        assertExpectedVersion(zoneId, current, expectedVersion);
        return current;
    }
}

export class DatabaseZoneEventRepository implements ZoneEventStore {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {}

    async append(events: ZoneHistoryEvent[], expectedVersion?: number): Promise<ZoneHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        return this.prisma.$transaction(tx => new TransactionZoneEventStore(tx).append(events, expectedVersion));
    }

    async getEventsById(zoneId: string): Promise<ZoneHistoryEvent[]> {
        return new TransactionZoneEventStore(this.prisma).getEventsById(zoneId);
    }

    async getEvents(): Promise<ZoneHistoryEvent[]> {
        return new TransactionZoneEventStore(this.prisma).getEvents();
    }

    async withLockedZones<T>(zoneIds: string[], work: (store: ZoneEventStore) => Promise<T>): Promise<T> {
        const orderedIds = sortedUnique(zoneIds);
        return this.prisma.$transaction(async tx => {
            if (orderedIds.length > 0) {
                await tx.$queryRaw(Prisma.sql`
                    SELECT "id" FROM "public"."Zone"
                    WHERE "id" IN (${Prisma.join(orderedIds)})
                    ORDER BY "id" ASC
                    FOR UPDATE
                `);
            }
            return work(new TransactionZoneEventStore(tx));
        });
    }
}

type ZoneHistoryRow = Pick<ZoneHistory,
    "eventType" | "zoneId" | "version" | "createdAt" | "createdBy" | "occurredAt" | "reason"> & {
    payload: Prisma.JsonValue | null;
};

function textOrDefault(value: unknown, fallback: string): string {
    return typeof value === "string" ? value : fallback;
}

function numberOrDefault(value: unknown, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function toDomainZoneEvent(row: ZoneHistoryRow): ZoneHistoryEvent {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const common = {
        zoneId: row.zoneId,
        version: row.version,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        occurredAt: row.occurredAt,
        reason: row.reason ?? undefined
    };
    switch (row.eventType) {
        case "ZONE_CREATED":
            return {...common, eventType: "ZONE_CREATED", payload: payload as ZoneCreatedPayload};
        case "ZONE_RENAMED":
            return {
                ...common,
                eventType: "ZONE_RENAMED",
                payload: {
                    oldName: textOrDefault(payload.oldName, ""),
                    newName: textOrDefault(payload.newName, "")
                }
            };
        case "ZONE_RESIZED":
            return {
                ...common,
                eventType: "ZONE_RESIZED",
                payload: {
                    oldWidth: numberOrDefault(payload.oldWidth, 0),
                    oldDepth: numberOrDefault(payload.oldDepth, 0),
                    newWidth: numberOrDefault(payload.newWidth, 0),
                    newDepth: numberOrDefault(payload.newDepth, 0)
                }
            };
        case "ZONE_ACTIVATED":
            return {...common, eventType: "ZONE_ACTIVATED", payload: {isActive: true}};
        case "ZONE_DEACTIVATED":
            return {...common, eventType: "ZONE_DEACTIVATED", payload: {isActive: false}};
        default:
            throw new Error(`Unknown zone event type: ${row.eventType}`);
    }
}
