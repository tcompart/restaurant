import {Prisma, PrismaClient} from "@prisma/client";
import {DomainEvent, isStreamType, STREAM_TYPES, StreamType} from "./event";
import {createPrismaClient} from "../prisma/client";
import {ConcurrencyError} from "../error/errorHandling";

/** Central store for the events of all stream types; every stream is versioned on its own. */
export interface EventStore {
    /** Events of one stream ordered by version, optionally restricted to occurredAt within [from, to]. */
    readStream(streamType: StreamType, streamId: string, from?: Date, to?: Date): Promise<DomainEvent[]>;

    /** Events of all streams of the given type, ordered by position. */
    readStreams(streamType: StreamType, from?: Date, to?: Date): Promise<DomainEvent[]>;

    /** Events of all streams of the given types after the given position, ordered by position. */
    readAll(streamTypes: StreamType[], afterPosition?: number): Promise<DomainEvent[]>;

    /**
     * Appends the given events atomically: either all of them are stored or none.
     * Only the creation event of a stream type opens a new stream, every other event requires an existing one.
     * The expected version applies to every stream touched by the batch.
     */
    append<E extends DomainEvent>(events: E[], expectedVersion?: number): Promise<E[]>;
}

function streamKey(streamType: StreamType, streamId: string): string {
    return `${streamType}/${streamId}`;
}

function isOpeningEvent(event: DomainEvent): boolean {
    return event.eventType === STREAM_TYPES[event.streamType].openingEvent;
}

function assertStreamIsOpenedOnce(event: DomainEvent, currentVersion: number): void {
    const {label} = STREAM_TYPES[event.streamType];
    const streamExists = currentVersion > 0;
    if (isOpeningEvent(event) && streamExists) {
        throw new Error(`${label} ${event.streamId} already exists`);
    }
    if (!isOpeningEvent(event) && !streamExists) {
        throw new Error(`${label} ${event.streamId} not found`);
    }
}

function assertExpectedVersion(event: DomainEvent, currentVersion: number, expectedVersion?: number): void {
    if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
        throw new ConcurrencyError(event.streamType, event.streamId);
    }
}

function isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function isWithin(event: DomainEvent, from?: Date, to?: Date): boolean {
    const eventTime = new Date(event.occurredAt).getTime();
    return (!from || eventTime >= from.getTime()) && (!to || eventTime <= to.getTime());
}

export class InMemoryEventStore implements EventStore {
    private events: DomainEvent[] = [];

    async append<E extends DomainEvent>(events: E[], expectedVersion?: number): Promise<E[]> {
        const versions = new Map<string, number>();
        const lastPosition = this.events.length;
        const staged = events.map((event, index) => {
            const key = streamKey(event.streamType, event.streamId);
            const current = versions.get(key) ?? this.verifiedCurrentVersion(event, expectedVersion);
            assertStreamIsOpenedOnce(event, current);
            const version = event.version ?? current + 1;
            versions.set(key, version);
            return {...event, version, position: lastPosition + index + 1};
        });
        this.events = [...this.events, ...staged];
        return staged;
    }

    async readStream(streamType: StreamType, streamId: string, from?: Date, to?: Date): Promise<DomainEvent[]> {
        return this.events.filter(event =>
            event.streamType === streamType && event.streamId === streamId && isWithin(event, from, to));
    }

    async readStreams(streamType: StreamType, from?: Date, to?: Date): Promise<DomainEvent[]> {
        return this.events.filter(event => event.streamType === streamType && isWithin(event, from, to));
    }

    async readAll(streamTypes: StreamType[], afterPosition = 0): Promise<DomainEvent[]> {
        return this.events.filter(event => streamTypes.includes(event.streamType) && (event.position ?? 0) > afterPosition);
    }

    private verifiedCurrentVersion(event: DomainEvent, expectedVersion?: number): number {
        const current = this.events
            .filter(stored => stored.streamType === event.streamType && stored.streamId === event.streamId)
            .reduce((max, stored) => Math.max(max, stored.version ?? 0), 0);
        assertExpectedVersion(event, current, expectedVersion);
        return current;
    }
}

type Transaction = Prisma.TransactionClient;

/**
 * Streams whose id is referenced by foreign keys of other tables get an identity row when they are opened,
 * inside the same transaction as their creation event.
 */
const IDENTITY_ANCHORS: Partial<Record<StreamType, (tx: Transaction, streamId: string) => Promise<unknown>>> = {
    TABLE: (tx, streamId) => tx.table.upsert({where: {id: streamId}, create: {id: streamId}, update: {}})
};

export class DatabaseEventStore implements EventStore {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {}

    async append<E extends DomainEvent>(events: E[], expectedVersion?: number): Promise<E[]> {
        if (events.length === 0) {
            return [];
        }
        return this.prisma.$transaction(async tx => {
            let position = await this.reservePositions(tx, events.length);
            const versions = new Map<string, number>();
            const saved: E[] = [];
            for (const event of events) {
                const key = streamKey(event.streamType, event.streamId);
                const current = versions.get(key) ?? await this.verifiedCurrentVersion(tx, event, expectedVersion);
                assertStreamIsOpenedOnce(event, current);
                const version = event.version ?? current + 1;
                position += 1;
                await this.write(tx, {...event, version, position});
                versions.set(key, version);
                saved.push({...event, version, position});
            }
            return saved;
        });
    }

    async readStream(streamType: StreamType, streamId: string, from?: Date, to?: Date): Promise<DomainEvent[]> {
        const rows = await this.prisma.event.findMany({
            where: {streamType, streamId, occurredAt: {gte: from, lte: to}},
            orderBy: {version: "asc"}
        });
        return rows.map(toDomainEvent);
    }

    async readStreams(streamType: StreamType, from?: Date, to?: Date): Promise<DomainEvent[]> {
        const rows = await this.prisma.event.findMany({
            where: {streamType, occurredAt: {gte: from, lte: to}},
            orderBy: {position: "asc"}
        });
        return rows.map(toDomainEvent);
    }

    async readAll(streamTypes: StreamType[], afterPosition = 0): Promise<DomainEvent[]> {
        const rows = await this.prisma.event.findMany({
            where: {streamType: {in: streamTypes}, position: {gt: afterPosition}},
            orderBy: {position: "asc"}
        });
        return rows.map(toDomainEvent);
    }

    /**
     * Moves the counter row by the number of events and returns the position before them. The row lock is held
     * until commit, so concurrent appends wait and positions become visible in order without gaps.
     */
    private async reservePositions(tx: Transaction, count: number): Promise<number> {
        const counter = await tx.eventPosition.update({where: {id: 1}, data: {value: {increment: count}}});
        return counter.value - count;
    }

    private async write(tx: Transaction, event: DomainEvent & { version: number; position: number }): Promise<void> {
        if (isOpeningEvent(event)) {
            await IDENTITY_ANCHORS[event.streamType]?.(tx, event.streamId);
        }
        try {
            await tx.event.create({
                data: {
                    streamType: event.streamType,
                    streamId: event.streamId,
                    version: event.version,
                    position: event.position,
                    eventType: event.eventType,
                    payload: event.payload as Prisma.InputJsonValue,
                    createdAt: event.createdAt,
                    createdBy: event.createdBy,
                    occurredAt: event.occurredAt,
                    reason: event.reason
                }
            });
        } catch (error) {
            throw isUniqueViolation(error) ? new ConcurrencyError(event.streamType, event.streamId) : error;
        }
    }

    private async verifiedCurrentVersion(tx: Transaction, event: DomainEvent, expectedVersion?: number): Promise<number> {
        const last = await tx.event.findFirst({
            where: {streamType: event.streamType, streamId: event.streamId},
            orderBy: {version: "desc"},
            select: {version: true}
        });
        const current = last?.version ?? 0;
        assertExpectedVersion(event, current, expectedVersion);
        return current;
    }
}

type EventRow = {
    streamType: string;
    streamId: string;
    version: number;
    position: number;
    eventType: string;
    createdAt: Date;
    createdBy: string;
    occurredAt: Date;
    reason: string | null;
    payload: Prisma.JsonValue | null;
};

function toDomainEvent(row: EventRow): DomainEvent {
    if (!isStreamType(row.streamType)) {
        throw new Error(`Unknown stream type: ${row.streamType}`);
    }
    return {
        streamType: row.streamType,
        streamId: row.streamId,
        version: row.version,
        position: row.position,
        eventType: row.eventType,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        occurredAt: row.occurredAt,
        reason: row.reason ?? undefined,
        payload: row.payload ?? {}
    };
}
