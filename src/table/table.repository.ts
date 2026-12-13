import Table, {TableEntity, TableSetupStatus} from "./table";
import * as crypto from "node:crypto";
import {createPrismaClient} from "../prisma/client";
import {
    createTableSetupStatusChangedEvent,
    createTableStatusInitializedEvent,
    TableHistoryEvent
} from "./history/event";
import {TableHistoryReasonCode, TableSetupStatus as PrismaTableSetupStatus} from "@prisma/client";

const ACTIVE_TABLE_STATUSES = new Set<TableSetupStatus>([
    PrismaTableSetupStatus.SET_UP,
    PrismaTableSetupStatus.STORED,
    PrismaTableSetupStatus.UNKNOWN
]);

export interface TableRepository {
    upsert(table: Table & {id?: string}): Promise<TableEntity>;

    getAll(): Promise<TableEntity[]>;

    getById(id: string): Promise<TableEntity | null>;

    deleteAll(): Promise<void>;

    createMany(tables: Table[]): Promise<void>;

    getActiveAndAvailableTables(): Promise<TableEntity[]>;
}

export class InMemoryTableRepository extends Array<TableEntity> implements TableRepository {

    private readonly events: Map<string, Array<TableHistoryEvent>> = new Map();

    async createMany(tables: Table[]): Promise<void> {
        const entities = tables.map(table => new TableEntity(
            table.minCapacity, table.maxCapacity, table.name, table.isCommunityTable,
            table.shape, table.isActive, table.setupStatus
        ));
        entities.forEach(entity => {
            if (!entity.id) {
                entity.id = crypto.randomUUID();
            }
            let events = this.events.get(entity.id) ||[];
            if (events) {
                events.push(createTableStatusInitializedEvent(entity.id, "system", new Date()));
            }
            this.events.set(entity.id, events);
        })
        this.push(...entities);
    }

    upsert(table: Table & {id?: string}): Promise<TableEntity> {
        const previousStatus = table.id ? this.find(t => t.id === table.id)?.setupStatus : undefined;
        const tableEntity = new TableEntity(
            table.minCapacity,
            table.maxCapacity,
            table.name,
            table.isCommunityTable,
            table.shape,
            table.isActive,
            table.setupStatus
        );
        if (table.id) {
            tableEntity.id = table.id;
        }

        if (previousStatus && previousStatus !== table.setupStatus) {
            let events = this.events.get(tableEntity.id) || [];
            events.push(createTableSetupStatusChangedEvent(
                tableEntity.id,
                "system",
                new Date(),
                {oldSetupStatus: previousStatus, newSetupStatus: table.setupStatus},
                TableHistoryReasonCode.MANUAL_UPDATE
            ));
            this.events.set(tableEntity.id, events);
        }
        this.push(tableEntity);
        return Promise.resolve(tableEntity);
    }

    getAll(): Promise<TableEntity[]> {
        return Promise.resolve(Array.from(this));
    }

    getById(id: string): Promise<TableEntity | null> {
        const table = this.find(t => t.id === id);
        return Promise.resolve(table || null);
    }

    deleteAll(): Promise<void> {
        this.length = 0;
        this.events.clear();
        return Promise.resolve();
    }

    getActiveAndAvailableTables(): Promise<TableEntity[]> {
        return Promise.resolve(Array.from(this).filter(t => t.isActive && ACTIVE_TABLE_STATUSES.has(t.setupStatus)));
    }
}

function isPrismaSetupStatus(value: unknown): value is TableSetupStatus {
    return typeof value === "string" &&
        Object.values(PrismaTableSetupStatus).includes(value as TableSetupStatus);
}

function tableData(table: Table) {
    if (!isPrismaSetupStatus(table.setupStatus)) {
        throw new Error(`Unsupported table setup status: ${table.setupStatus}`);
    }

    return {
        name: table.name,
        shape: table.shape,
        minCapacity: table.minCapacity,
        maxCapacity: table.maxCapacity,
        communityTable: table.isCommunityTable,
        isActive: table.isActive,
        setupStatus: table.setupStatus
    };
}

export class DatabaseTableRepository implements TableRepository {

    constructor(private readonly prisma = createPrismaClient()) {}

    async disconnect(): Promise<void> {
        await this.prisma.$disconnect();
    }

    async createMany(tables: Table[]): Promise<void> {
        if (tables.length === 0) {
            return;
        }
        if ((await this.getAll()).length > 0) {
            return;
        }
        await this.prisma.table.createMany({data: tables.map(tableData)});
    }

    async upsert(table: Table & { id?: string }): Promise<TableEntity> {
        const id = table.id ?? crypto.randomUUID();

        const data = tableData(table);

        const saved = await this.prisma.table.upsert({
            where: {id},
            update: data,
            create: {id, ...data}
        });

        const entity = new TableEntity(
            saved.minCapacity,
            saved.maxCapacity,
            saved.name,
            saved.communityTable,
            saved.shape,
            saved.isActive,
            saved.setupStatus
        );
        entity.id = saved.id;
        return entity;
    }

    async getAll(): Promise<TableEntity[]> {
        const tables = await this.prisma.table.findMany();
        return tables.map(t => {
            const entity = new TableEntity(
                t.minCapacity,
                t.maxCapacity,
                t.name,
                t.communityTable,
                t.shape,
                t.isActive,
                t.setupStatus
            );
            entity.id = t.id;
            return entity;
        });
    }

    async getById(id: string): Promise<TableEntity | null> {
        const table = await this.prisma.table.findUnique({ where: { id } });
        if (!table) {
            return null;
        }
        const entity = new TableEntity(
            table.minCapacity,
            table.maxCapacity,
            table.name,
            table.communityTable,
            table.shape,
            table.isActive,
            table.setupStatus
        );
        entity.id = table.id;
        return entity;
    }

    async deleteAll() {
        await this.prisma.$transaction([
            this.prisma.reservationTable.deleteMany(),
            this.prisma.table.deleteMany()
        ]);
    }

    async getActiveAndAvailableTables(): Promise<TableEntity[]> {
        const tables = await this.prisma.table.findMany({
            where: {
                isActive: true,
                setupStatus:{ in: Array.from(ACTIVE_TABLE_STATUSES) }
            }});
        return tables.map(t => {
            const entity = new TableEntity(
                t.minCapacity,
                t.maxCapacity,
                t.name,
                t.communityTable,
                t.shape,
                t.isActive,
                t.setupStatus
            );
            entity.id = t.id;
            return entity;
        });
    }
}