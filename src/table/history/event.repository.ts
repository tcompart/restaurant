import {Prisma, TableSetupStatus} from "@prisma/client";
import {
    createTableActivatedEvent,
    createTableDeactivatedEvent,
    createTableSetupStatusChangedEvent,
    createTableStatusInitializedEvent,
    TableHistoryEvent
} from "./event";
import {createPrismaClient} from "../../prisma/client";

export interface ReadEventStore{
    getEvents(tableId: string, from?: Date, to?: Date): Promise<TableHistoryEvent[]>;
}

export interface WriteEventStore {
    appendEvent(event: TableHistoryEvent): Promise<TableHistoryEvent>;
}

export class InMemoryEventStore implements ReadEventStore, WriteEventStore{
    private readonly events: Map<string, Array<TableHistoryEvent>> = new Map();

    async appendEvent(event: TableHistoryEvent): Promise<TableHistoryEvent> {
        const tableEvents = this.events.get(event.tableId) || [];
        const latestEvent = [...tableEvents].pop();
        const withVersion = {
            ...event,
            version: event.version ?? (latestEvent?.version ?? 0) + 1
        };
        tableEvents.push(withVersion);
        this.events.set(event.tableId, tableEvents);
        return withVersion;
    }

    async getEvents(tableId: string, from?: Date, to?: Date): Promise<TableHistoryEvent[]> {
        const tableEvents = this.events.get(tableId) || [];
        return tableEvents.filter(event => {
            const eventTime = new Date(event.occurredAt).getTime();
            return (!from || eventTime >= from.getTime()) && (!to || eventTime <= to.getTime());
        });
    }
}

export class DatabaseEventRepository implements ReadEventStore, WriteEventStore {
    constructor(private readonly prisma = createPrismaClient()) {}

    async appendEvent(event: TableHistoryEvent): Promise<TableHistoryEvent> {
        const lastEvent = await this.prisma.tableHistory.findFirst({
            where: { tableId: event.tableId },
            orderBy: { version: "desc" },
            select: { version: true }
        });
        const version = event.version ?? (lastEvent?.version ?? 0) + 1;

        await this.prisma.tableHistory.create({
            data: {
                eventType: event.eventType,
                payload: event.payload as Prisma.InputJsonValue,
                tableId: event.tableId,
                version,
                createdAt: event.createdAt,
                createdBy: event.createdBy,
                occurredAt: event.occurredAt,
                reasonCode: event.reasonCode
            }
        });
        return {...event, version};
    }

    async getEvents(tableId: string, from?: Date, to?: Date): Promise<TableHistoryEvent[]> {
        const events = await this.prisma.tableHistory.findMany({
            where: {
                tableId,
                occurredAt: {
                    gte: from,
                    lte: to
                }
            },
            orderBy: {
                version: 'asc'
            }
        });
        return events.map(event => {
            switch (event.eventType) {
                case "TABLE_STATUS_INITIALIZED": {
                    return {
                        ...createTableStatusInitializedEvent(event.tableId, event.createdBy, event.occurredAt, event.reasonCode),
                        createdAt: event.createdAt,
                        version: event.version,
                        payload: (event.payload as Record<string, unknown>) ?? {}
                    };
                }
                case "TABLE_ACTIVATED": {
                    return {
                        ...createTableActivatedEvent(event.tableId, event.createdBy, event.occurredAt, event.reasonCode),
                        createdAt: event.createdAt,
                        version: event.version,
                        payload: (event.payload as Record<string, unknown>) ?? {isActive: true}
                    };
                }
                case "TABLE_DEACTIVATED": {
                    return {
                        ...createTableDeactivatedEvent(
                            event.tableId,
                            event.createdBy,
                            event.occurredAt,
                            event.reasonCode
                        ),
                        createdAt: event.createdAt,
                        version: event.version
                    };
                }
                case "TABLE_SETUP_STATUS_CHANGED": {
                    const payload = (event.payload as Partial<{oldSetupStatus: TableSetupStatus; newSetupStatus: TableSetupStatus}>) ?? {};
                    return {
                        ...createTableSetupStatusChangedEvent(
                            event.tableId,
                            event.createdBy,
                            event.occurredAt,
                            {
                                oldSetupStatus: payload.oldSetupStatus ?? "UNKNOWN",
                                newSetupStatus: payload.newSetupStatus ?? "UNKNOWN"
                            },
                            event.reasonCode
                        ),
                        createdAt: event.createdAt,
                        version: event.version
                    };
                }
            }
        });
    }
}