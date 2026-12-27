import Table, {TableDto, TableDtoProps, TableSetupStatus} from "../table";
import {EventStore} from "./event.repository";
import {TableHistoryEvent} from "./event";

/** Setup states in which a table may be offered for reservations (tasks clarify or prepare the rest). */
export const RESERVABLE_SETUP_STATUSES: ReadonlySet<TableSetupStatus> = new Set<TableSetupStatus>(["SET_UP", "STORED", "UNKNOWN"]);

function withChanges(table: Table, changes: Partial<TableDtoProps>): TableDto {
    return new TableDto({
        id: table.id,
        name: table.name,
        shape: table.shape,
        width: table.width,
        depth: table.depth,
        height: table.height,
        minCapacity: table.minCapacity,
        maxCapacity: table.maxCapacity,
        communityTable: table.isCommunityTable,
        isActive: table.isActive,
        setupStatus: table.setupStatus,
        ...changes
    });
}

export function applyEvent(table: Table | undefined, event: TableHistoryEvent): Table {
    if (event.eventType === "TABLE_CREATED") {
        const {width, depth, height, shape} = event.payload;
        const dimensions = [width, depth, height];
        const present = dimensions.filter(value => value !== undefined).length;
        if (present !== 0 && (present !== 3
            || !dimensions.every(value => typeof value === "number" && Number.isSafeInteger(value) && value > 0)
            || (shape === "round" && width !== depth))) {
            throw new Error(`Invalid dimensions in TABLE_CREATED for table ${event.tableId}`);
        }
        return new TableDto({...event.payload, id: event.tableId});
    }
    if (!table) {
        throw new Error(`Received ${event.eventType} for unknown table ${event.tableId}`);
    }
    switch (event.eventType) {
        case "TABLE_ACTIVATED":
            return withChanges(table, {isActive: true});
        case "TABLE_DEACTIVATED":
            return withChanges(table, {isActive: false});
        case "TABLE_SETUP_STATUS_CHANGED":
            return withChanges(table, {setupStatus: event.payload.newSetupStatus});
        case "TABLE_STATE_CHANGED":
            return withChanges(table, {communityTable: event.payload.newState === "COMMUNITY"});
        case "TABLE_NAME_CHANGED":
            return withChanges(table, {name: event.payload.newName});
    }
}

export function replay(events: TableHistoryEvent[]): Table[] {
    const tables = new Map<string, Table>();
    for (const event of events) {
        tables.set(event.tableId, applyEvent(tables.get(event.tableId), event));
    }
    return [...tables.values()];
}

export interface TableView {
    getAllTables(): Promise<Table[]>;

    findTableById(tableId: string): Promise<Table | null>;

    getTableById(tableId: string): Promise<Table>;

    getVersionedTableById(tableId: string): Promise<{ table: Table; version: number }>;

    getActiveAndAvailableTables(): Promise<Table[]>;
}

export class TableViewService implements TableView {

    constructor(private readonly eventStore: EventStore) {}

    async getAllTables(): Promise<Table[]> {
        return replay(await this.eventStore.getEvents());
    }

    async findTableById(tableId: string): Promise<Table | null> {
        const events = await this.eventStore.getEventsById(tableId);
        return events.length === 0 ? null : replay(events)[0];
    }

    async getTableById(tableId: string): Promise<Table> {
        const table = await this.findTableById(tableId);
        if (!table) {
            throw new Error(`Table ${tableId} not found`);
        }
        return table;
    }

    async getVersionedTableById(tableId: string): Promise<{ table: Table; version: number }> {
        const events = await this.eventStore.getEventsById(tableId);
        if (events.length === 0) {
            throw new Error(`Table ${tableId} not found`);
        }
        return {table: replay(events)[0], version: events.at(-1)?.version ?? 0};
    }

    async getActiveAndAvailableTables(): Promise<Table[]> {
        return (await this.getAllTables()).filter(t => t.isActive && RESERVABLE_SETUP_STATUSES.has(t.setupStatus));
    }
}
