import Table, {TableDto, TableDtoProps, TableSetupStatus} from "../table";
import {EventStore} from "../../eventstore/event.store";
import {Projection, project, Snapshot} from "../../eventstore/projection";
import {TableHistoryEvent, toTableEvent} from "./event";

/** Setup states in which a table may be offered for reservations (tasks clarify or prepare the rest). */
export const RESERVABLE_SETUP_STATUSES: ReadonlySet<TableSetupStatus> = new Set<TableSetupStatus>(["SET_UP", "STORED", "UNKNOWN"]);

function withChanges(table: Table, changes: Partial<TableDtoProps>): TableDto {
    return new TableDto({
        id: table.id,
        name: table.name,
        shape: table.shape,
        minCapacity: table.minCapacity,
        maxCapacity: table.maxCapacity,
        communityTable: table.isCommunityTable,
        isActive: table.isActive,
        setupStatus: table.setupStatus,
        ...changes
    });
}

function existing(table: Table | undefined, event: TableHistoryEvent): Table {
    if (!table) {
        throw new Error(`Received ${event.eventType} for unknown table ${event.streamId}`);
    }
    return table;
}

/** Builds the current state of a table from its events, one handler per event type. */
export const TABLE_PROJECTION: Projection<TableHistoryEvent, Table> = {
    TABLE_CREATED: (_table, event) => new TableDto({...event.payload, id: event.streamId}),
    TABLE_ACTIVATED: (table, event) => withChanges(existing(table, event), {isActive: true}),
    TABLE_DEACTIVATED: (table, event) => withChanges(existing(table, event), {isActive: false}),
    TABLE_SETUP_STATUS_CHANGED: (table, event) => withChanges(existing(table, event), {setupStatus: event.payload.newSetupStatus}),
    TABLE_STATE_CHANGED: (table, event) => withChanges(existing(table, event), {communityTable: event.payload.newState === "COMMUNITY"}),
    TABLE_NAME_CHANGED: (table, event) => withChanges(existing(table, event), {name: event.payload.newName})
};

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
        const events = await this.eventStore.readStreams("TABLE");
        return [...project(TABLE_PROJECTION, events.map(toTableEvent)).values()].map(snapshot => snapshot.state);
    }

    async findTableById(tableId: string): Promise<Table | null> {
        return (await this.findSnapshot(tableId))?.state ?? null;
    }

    async getTableById(tableId: string): Promise<Table> {
        return (await this.getVersionedTableById(tableId)).table;
    }

    async getVersionedTableById(tableId: string): Promise<{ table: Table; version: number }> {
        const snapshot = await this.findSnapshot(tableId);
        if (!snapshot) {
            throw new Error(`Table ${tableId} not found`);
        }
        return {table: snapshot.state, version: snapshot.version};
    }

    async getActiveAndAvailableTables(): Promise<Table[]> {
        return (await this.getAllTables()).filter(t => t.isActive && RESERVABLE_SETUP_STATUSES.has(t.setupStatus));
    }

    private async findSnapshot(tableId: string): Promise<Snapshot<Table> | undefined> {
        const events = await this.eventStore.readStream("TABLE", tableId);
        return project(TABLE_PROJECTION, events.map(toTableEvent)).get(tableId);
    }
}
