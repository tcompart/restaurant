import {Prisma, PrismaClient, TableHistory} from "@prisma/client";
import {isTableState, TableCreatedPayload, TableHistoryEvent, TableState} from "./event";
import {createPrismaClient} from "../../prisma/client";
import {isTableSetupStatus, TableSetupStatus} from "../table";
import {TableConcurrencyError} from "../../error/errorHandling";

export interface EventStore {
    getEventsById(tableId: string, from?: Date, to?: Date): Promise<TableHistoryEvent[]>;

    /** All events of all tables; per table ordered by version. */
    getEvents(from?: Date, to?: Date): Promise<TableHistoryEvent[]>;

    /**
     * Appends the given events atomically: either all of them are stored or none.
     * A TABLE_CREATED event opens a new stream, every other event requires an existing one.
     */
    append(events: TableHistoryEvent[], expectedVersion?: number): Promise<TableHistoryEvent[]>;

    appendEvent(event: TableHistoryEvent): Promise<TableHistoryEvent>;
}

function assertStreamTransition(event: TableHistoryEvent, currentVersion: number): void {
    if (event.eventType === "TABLE_CREATED" && currentVersion > 0) {
        throw new Error(`Table ${event.tableId} already exists`);
    }
    if (event.eventType !== "TABLE_CREATED" && currentVersion === 0) {
        throw new Error(`Table ${event.tableId} not found`);
    }
}

function assertExpectedVersion(tableId: string, currentVersion: number, expectedVersion?: number): void {
    if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
        throw new TableConcurrencyError(tableId);
    }
}

function isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function isWithin(event: TableHistoryEvent, from?: Date, to?: Date): boolean {
    const eventTime = new Date(event.occurredAt).getTime();
    return (!from || eventTime >= from.getTime()) && (!to || eventTime <= to.getTime());
}

export class InMemoryEventStore implements EventStore {
    private events: TableHistoryEvent[] = [];

    async append(events: TableHistoryEvent[], expectedVersion?: number): Promise<TableHistoryEvent[]> {
        const versions = new Map<string, number>();
        const staged = events.map(event => {
            const current = versions.get(event.tableId) ?? this.verifiedCurrentVersion(event.tableId, expectedVersion);
            assertStreamTransition(event, current);
            const version = event.version ?? current + 1;
            versions.set(event.tableId, version);
            return {...event, version};
        });
        this.events = [...this.events, ...staged];
        return staged;
    }

    async appendEvent(event: TableHistoryEvent): Promise<TableHistoryEvent> {
        const [saved] = await this.append([event]);
        return saved;
    }

    async getEventsById(tableId: string, from?: Date, to?: Date): Promise<TableHistoryEvent[]> {
        return this.events.filter(event => event.tableId === tableId && isWithin(event, from, to));
    }

    async getEvents(from?: Date, to?: Date): Promise<TableHistoryEvent[]> {
        return this.events.filter(event => isWithin(event, from, to));
    }

    private verifiedCurrentVersion(tableId: string, expectedVersion?: number): number {
        const current = this.currentVersion(tableId);
        assertExpectedVersion(tableId, current, expectedVersion);
        return current;
    }

    private currentVersion(tableId: string): number {
        return this.events
            .filter(event => event.tableId === tableId)
            .reduce((max, event) => Math.max(max, event.version ?? 0), 0);
    }
}

export class DatabaseEventRepository implements EventStore {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {}

    async append(events: TableHistoryEvent[], expectedVersion?: number): Promise<TableHistoryEvent[]> {
        if (events.length === 0) {
            return [];
        }
        return this.prisma.$transaction(async tx => {
            const versions = new Map<string, number>();
            const saved: TableHistoryEvent[] = [];
            for (const event of events) {
                const current = versions.get(event.tableId) ?? await this.verifiedCurrentVersion(tx, event.tableId, expectedVersion);
                assertStreamTransition(event, current);
                const version = event.version ?? current + 1;
                await this.write(tx, event, version);
                versions.set(event.tableId, version);
                saved.push({...event, version});
            }
            return saved;
        });
    }

    async appendEvent(event: TableHistoryEvent): Promise<TableHistoryEvent> {
        const [saved] = await this.append([event]);
        return saved;
    }

    async getEventsById(tableId: string, from?: Date, to?: Date): Promise<TableHistoryEvent[]> {
        const rows = await this.prisma.tableHistory.findMany({
            where: {tableId, occurredAt: {gte: from, lte: to}},
            orderBy: {version: 'asc'}
        });
        return rows.map(toDomainEvent);
    }

    async getEvents(from?: Date, to?: Date): Promise<TableHistoryEvent[]> {
        const rows = await this.prisma.tableHistory.findMany({
            where: {occurredAt: {gte: from, lte: to}},
            orderBy: [{version: 'asc'}, {createdAt: 'asc'}]
        });
        return rows.map(toDomainEvent);
    }

    private async write(tx: Prisma.TransactionClient, event: TableHistoryEvent, version: number): Promise<void> {
        if (event.eventType === "TABLE_CREATED") {
            // The identity anchor lets reservations, tasks and history reference the table.
            await tx.table.upsert({where: {id: event.tableId}, create: {id: event.tableId}, update: {}});
        }
        try {
            await tx.tableHistory.create({
                data: {
                    eventType: event.eventType,
                    payload: event.payload as Prisma.InputJsonValue,
                    tableId: event.tableId,
                    version,
                    createdAt: event.createdAt,
                    createdBy: event.createdBy,
                    occurredAt: event.occurredAt,
                    reason: event.reason
                }
            });
        } catch (error) {
            throw isUniqueViolation(error) ? new TableConcurrencyError(event.tableId) : error;
        }
    }

    private async verifiedCurrentVersion(tx: Prisma.TransactionClient, tableId: string, expectedVersion?: number): Promise<number> {
        const current = await this.currentVersion(tx, tableId);
        assertExpectedVersion(tableId, current, expectedVersion);
        return current;
    }

    private async currentVersion(tx: Prisma.TransactionClient, tableId: string): Promise<number> {
        const last = await tx.tableHistory.findFirst({
            where: {tableId},
            orderBy: {version: "desc"},
            select: {version: true}
        });
        return last?.version ?? 0;
    }
}

type TableHistoryRow = Pick<TableHistory,
    "eventType" | "tableId" | "version" | "createdAt" | "createdBy" | "occurredAt" | "reason"> & {
    payload: Prisma.JsonValue | null
};

function textOrDefault(value: unknown, fallback: string): string {
    return typeof value === "string" ? value : fallback;
}

function setupStatusOrDefault(value: unknown, fallback: TableSetupStatus): TableSetupStatus {
    return isTableSetupStatus(value) ? value : fallback;
}

function stateOrDefault(value: unknown, fallback: TableState): TableState {
    return isTableState(value) ? value : fallback;
}

export function toDomainEvent(row: TableHistoryRow): TableHistoryEvent {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const common = {
        tableId: row.tableId,
        version: row.version,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
        occurredAt: row.occurredAt,
        reason: row.reason ?? undefined
    };
    switch (row.eventType) {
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
            throw new Error(`Unknown event type: ${row.eventType}`);
    }
}
