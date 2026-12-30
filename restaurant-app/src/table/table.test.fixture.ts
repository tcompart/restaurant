import {PrismaClient} from "@prisma/client";
import Table, {TableDto, TableDtoProps, TableSetupStatus} from "./table";
import {EventStore} from "../eventstore/event.store";
import {createTableCreatedEventFrom, createTableSetupStatusChangedEvent} from "./history/event";

/** Records TABLE_CREATED for every given table and returns them as stored. */
export async function storeTables(eventStore: EventStore, ...tables: Table[]): Promise<Table[]> {
    await eventStore.append(tables.map(table => createTableCreatedEventFrom(table, "test")));
    return tables;
}

export async function saveTable(eventStore: EventStore, table: Table): Promise<Table> {
    const [stored] = await storeTables(eventStore, table);
    return stored;
}

export async function storeTable(eventStore: EventStore, props: TableDtoProps = {}): Promise<Table> {
    const [table] = await storeTables(eventStore, new TableDto({
        minCapacity: 1,
        maxCapacity: 4,
        name: "Fenster",
        shape: "square",
        isActive: true,
        ...props
    }));
    return table;
}

export function createDefaultTable(id?: string): TableDto {
    return new TableDto({
        minCapacity: 1,
        maxCapacity: 8,
        name: "Standard",
        communityTable: false,
        shape: "unspecified",
        isActive: true,
        setupStatus: "UNKNOWN",
        id
    });
}

export async function changeSetupStatus(eventStore: EventStore, table: Table, newSetupStatus: TableSetupStatus): Promise<void> {
    await eventStore.append([createTableSetupStatusChangedEvent(
        table.id, "test", new Date(), {oldSetupStatus: table.setupStatus, newSetupStatus}, "test"
    )]);
}

/** Removes all tables, their event streams and every link to them (in foreign key order). */
export async function deleteAllTables(prisma: PrismaClient): Promise<void> {
    await prisma.$transaction([
        prisma.reservationTaskTable.deleteMany(),
        prisma.reservationTable.deleteMany(),
        prisma.event.deleteMany({where: {streamType: "TABLE"}}),
        prisma.table.deleteMany()
    ]);
}
