import {Client} from "pg";
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {PrismaClient} from "@prisma/client";
import {createPrismaClient} from "./client";
import {getDatabaseUrl} from "../bootstrap/environment";
import {DatabaseEventStore} from "../eventstore/event.store";
import {TableViewService} from "../table/history/table.view.service";
import TableService from "../table/table.service";
import {TableDto} from "../table/table";
import {createTableActivatedEvent} from "../table/history/event";

const MIGRATIONS_DIR = join(__dirname, "../../prisma/migrations");
const EVENT_STREAM_MIGRATION = "20261217100000_table_as_event_stream";
const USER_MANAGEMENT_MIGRATION = "20261218200000_user_management";
const MIGRATIONS = readdirSync(MIGRATIONS_DIR, {withFileTypes: true})
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
const BEFORE_EVENT_STREAM = MIGRATIONS.filter(name => name < EVENT_STREAM_MIGRATION);
const FROM_EVENT_STREAM = MIGRATIONS.filter(name => name >= EVENT_STREAM_MIGRATION && name < USER_MANAGEMENT_MIGRATION);
const FROM_USER_MANAGEMENT = MIGRATIONS.filter(name => name >= USER_MANAGEMENT_MIGRATION);

function databaseUrl(database: string): string {
    const url = new URL(getDatabaseUrl("postgresql://postgres:postgres@localhost:5432/postgres"));
    url.pathname = `/${database}`;
    return url.toString();
}

async function withClient<T>(url: string, work: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({connectionString: url});
    await client.connect();
    try {
        return await work(client);
    } finally {
        await client.end();
    }
}

async function applyMigrations(client: Client, names: string[]): Promise<void> {
    for (const name of names) {
        await client.query(readFileSync(join(MIGRATIONS_DIR, name, "migration.sql"), "utf8"));
    }
}

type LegacyTable = {
    id: string;
    name: string;
    shape: string;
    minCapacity: number;
    maxCapacity: number;
    communityTable: boolean;
    isActive: boolean;
    setupStatus: string;
};

type LegacyEvent = {
    tableId: string;
    eventType: "TABLE_STATUS_INITIALIZED" | "TABLE_ACTIVATED" | "TABLE_DEACTIVATED" | "TABLE_SETUP_STATUS_CHANGED";
    version: number;
    reasonCode: string;
    payload: object;
    occurredAt: string;
};

async function insertLegacyTable(client: Client, table: LegacyTable): Promise<void> {
    await client.query(
        `INSERT INTO "Table" ("id", "name", "shape", "minCapacity", "maxCapacity", "communityTable", "isActive", "setupStatus")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [table.id, table.name, table.shape, table.minCapacity, table.maxCapacity, table.communityTable, table.isActive, table.setupStatus]
    );
}

async function insertLegacyEvent(client: Client, event: LegacyEvent): Promise<void> {
    await client.query(
        `INSERT INTO "TableHistory" ("id", "eventType", "tableId", "version", "createdBy", "occurredAt", "reasonCode", "payload")
         VALUES ($1, $2, $3, $4, 'system', $5, $6, $7)`,
        [randomUUID(), event.eventType, event.tableId, event.version, event.occurredAt, event.reasonCode, JSON.stringify(event.payload)]
    );
}

describe("migration to the table event stream", () => {
    const adminUrl = databaseUrl("postgres");
    let database: string;
    let prisma: PrismaClient | undefined;

    beforeEach(async () => {
        database = `migration_test_${randomUUID().split("-").join("")}`;
        await withClient(adminUrl, client => client.query(`CREATE DATABASE "${database}"`));
    });

    afterEach(async () => {
        await prisma?.$disconnect();
        prisma = undefined;
        await withClient(adminUrl, client => client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`));
    });

    test("applies all migrations to an empty database and leaves a working event store", async () => {
        await withClient(databaseUrl(database), client => applyMigrations(client, MIGRATIONS));

        const columns = await withClient(databaseUrl(database), client => client.query(
            `SELECT column_name FROM information_schema.columns WHERE table_name = 'Table' ORDER BY column_name`
        ));
        expect(columns.rows.map(row => row.column_name)).toEqual(["id"]);

        prisma = createPrismaClient(databaseUrl(database));
        const eventStore = new DatabaseEventStore(prisma);
        const view = new TableViewService(eventStore);
        expect(await view.getAllTables()).toEqual([]);

        const table = await new TableService(eventStore, view).createTable(new TableDto({minCapacity: 2, maxCapacity: 4, name: "Neu", shape: "round"}));
        expect(await view.getAllTables()).toEqual([table]);
    });

    test("user migration removes legacy reservations and their links but retains tables", async () => {
        await withClient(databaseUrl(database), async client => {
            await applyMigrations(client, MIGRATIONS.filter(name => name < USER_MANAGEMENT_MIGRATION));
            await client.query(`INSERT INTO "Table" ("id") VALUES ('table1')`);
            await client.query(`INSERT INTO "Reservation" ("id", "at", "name", "email", "quantity") VALUES ('r1', now(), 'Guest', 'guest@example.com', 2)`);
            await client.query(`INSERT INTO "ReservationTable" ("reservationId", "tableId") VALUES ('r1', 'table1')`);
            await client.query(`INSERT INTO "ReservationTask" ("id", "reservationId", "taskType", "reason", "dueAt", "createdBy")
                                VALUES ('task1', 'r1', 'PREPARE_TABLE', 'Prepare', now(), 'system')`);
            await client.query(`INSERT INTO "ReservationTaskTable" ("taskId", "tableId") VALUES ('task1', 'table1')`);

            await applyMigrations(client, [USER_MANAGEMENT_MIGRATION]);

            for (const table of ["Reservation", "ReservationTable", "ReservationTask", "ReservationTaskTable"]) {
                const result = await client.query(`SELECT count(*)::int AS count FROM "${table}"`);
                expect(result.rows[0].count).toBe(0);
            }
            expect((await client.query(`SELECT "id" FROM "Table"`)).rows).toEqual([{id: "table1"}]);
            const columns = await client.query(`SELECT column_name, is_nullable FROM information_schema.columns
                                                WHERE table_schema = 'public' AND table_name = 'Reservation'
                                                  AND column_name IN ('name', 'email', 'userId')`);
            expect(columns.rows).toEqual([{column_name: "userId", is_nullable: "NO"}]);
        });
    });

    test("user migration permits multiple pending registrations without passwords or phone numbers", async () => {
        await withClient(databaseUrl(database), async client => {
            await applyMigrations(client, MIGRATIONS.filter(name => name <= USER_MANAGEMENT_MIGRATION));
            const result = await client.query(
                `INSERT INTO "auth"."User" ("id", "name", "emailEnc", "emailHash", "updatedAt")
                 VALUES ('user1', 'First', 'encrypted1', 'hash1', now()),
                        ('user2', 'Second', 'encrypted2', 'hash2', now())
                 RETURNING "phoneEnc", "phoneHash", "passwordHash", "is_verified"`
            );
            expect(result.rows).toEqual([
                {phoneEnc: null, phoneHash: null, passwordHash: null, is_verified: false},
                {phoneEnc: null, phoneHash: null, passwordHash: null, is_verified: false},
            ]);
        });
    });

    describe("on a database with the former schema, tables and events", () => {
        const tables: LegacyTable[] = [
            // No history at all.
            {id: "plain", name: "Ohne Historie", shape: "square", minCapacity: 2, maxCapacity: 4, communityTable: false, isActive: true, setupStatus: "SET_UP"},
            // Stream opened by TABLE_STATUS_INITIALIZED with the empty payload the former code wrote.
            {id: "initialized", name: "Initialisiert", shape: "round", minCapacity: 1, maxCapacity: 8, communityTable: true, isActive: false, setupStatus: "SET_UP"},
            // Stream without initial event, with version gaps and the early from/to payload notation.
            {id: "uninitialized", name: "Ohne Anfang", shape: "square", minCapacity: 4, maxCapacity: 6, communityTable: false, isActive: true, setupStatus: "BROKEN"},
            // Stream that does not match the row any more and contains a superfluous second initialization.
            {id: "drifted", name: "Abweichend", shape: "square", minCapacity: 1, maxCapacity: 2, communityTable: false, isActive: false, setupStatus: "STORED"}
        ];
        const events: LegacyEvent[] = [
            {tableId: "initialized", eventType: "TABLE_STATUS_INITIALIZED", version: 1, reasonCode: "UNKNOWN", payload: {}, occurredAt: "2026-12-01T10:00:00Z"},
            {tableId: "initialized", eventType: "TABLE_SETUP_STATUS_CHANGED", version: 2, reasonCode: "RESTORED", payload: {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"}, occurredAt: "2026-12-02T10:00:00Z"},
            {tableId: "initialized", eventType: "TABLE_DEACTIVATED", version: 3, reasonCode: "RENOVATION", payload: {isActive: false}, occurredAt: "2026-12-03T10:00:00Z"},

            {tableId: "uninitialized", eventType: "TABLE_DEACTIVATED", version: 2, reasonCode: "BROKEN", payload: {isActive: false}, occurredAt: "2026-12-01T10:00:00Z"},
            {tableId: "uninitialized", eventType: "TABLE_ACTIVATED", version: 5, reasonCode: "MANUAL_UPDATE", payload: {isActive: true}, occurredAt: "2026-12-02T10:00:00Z"},
            {tableId: "uninitialized", eventType: "TABLE_SETUP_STATUS_CHANGED", version: 7, reasonCode: "BROKEN", payload: {from: "STORED", to: "BROKEN", note: "Leg unstable"}, occurredAt: "2026-12-03T10:00:00Z"},

            {tableId: "drifted", eventType: "TABLE_STATUS_INITIALIZED", version: 1, reasonCode: "UNKNOWN", payload: {isActive: true, setupStatus: "SET_UP"}, occurredAt: "2026-12-01T10:00:00Z"},
            {tableId: "drifted", eventType: "TABLE_STATUS_INITIALIZED", version: 2, reasonCode: "UNKNOWN", payload: {}, occurredAt: "2026-12-02T10:00:00Z"}
        ];

        const historyOf = async (tableId: string) => (await withClient(databaseUrl(database), client => client.query(
            `SELECT "eventType", "version", "createdBy", "reason", "payload" FROM "TableHistory" WHERE "tableId" = $1 ORDER BY "version"`,
            [tableId]
        ))).rows;

        beforeEach(async () => {
            await withClient(databaseUrl(database), async client => {
                await applyMigrations(client, BEFORE_EVENT_STREAM);
                for (const table of tables) {
                    await insertLegacyTable(client, table);
                }
                for (const event of events) {
                    await insertLegacyEvent(client, event);
                }
                await client.query(`INSERT INTO "Reservation" ("id", "at", "name", "email", "quantity") VALUES ('r1', now(), 'Gast', 'gast@example.com', 2)`);
                await client.query(`INSERT INTO "ReservationTable" ("reservationId", "tableId") VALUES ('r1', 'initialized')`);
                await client.query(
                    `INSERT INTO "ReservationTask" ("id", "reservationId", "taskType", "reason", "dueAt", "createdBy")
                     VALUES ('task1', 'r1', 'PREPARE_TABLE', 'Vorbereiten', now(), 'system')`
                );
                await client.query(`INSERT INTO "ReservationTaskTable" ("taskId", "tableId") VALUES ('task1', 'drifted')`);

                await applyMigrations(client, FROM_EVENT_STREAM);
            });
            prisma = createPrismaClient(databaseUrl(database));
        });

        const db = (): PrismaClient => {
            if (!prisma) throw new Error("Database not migrated");
            return prisma;
        };

        const migrateToLatest = () => withClient(databaseUrl(database), client => applyMigrations(client, FROM_USER_MANAGEMENT));

        test("the central event store takes over every table stream unchanged", async () => {
            const columns = `"id", "eventType"::text, "version", "createdAt"::text, "createdBy", "occurredAt"::text, "reason", "payload"`;
            const query = (sql: string) => withClient(databaseUrl(database), async client => (await client.query(sql)).rows);
            const history = await query(`SELECT ${columns}, 'TABLE' AS "streamType", "tableId" AS "streamId" FROM "TableHistory" ORDER BY "id"`);

            await migrateToLatest();

            expect(history).not.toHaveLength(0);
            await expect(query(`SELECT ${columns}, "streamType", "streamId" FROM "Event" ORDER BY "id"`)).resolves.toEqual(history);
            await expect(query(`SELECT to_regclass('"TableHistory"') AS "table", to_regtype('"TableHistoryEvent"') AS "type"`))
                .resolves.toEqual([{table: null, type: null}]);
        });

        test("numbers the existing events gaplessly in stream order and continues after them", async () => {
            await migrateToLatest();
            const events = await db().event.findMany({orderBy: {position: "asc"}});

            expect(events.map(event => event.position)).toEqual(events.map((_event, index) => index + 1));
            for (const table of tables) {
                const versions = events.filter(event => event.streamId === table.id).map(event => event.version);
                expect(versions).toEqual([...versions].sort((left, right) => left - right));
            }

            const [appended] = await new DatabaseEventStore(db()).append([createTableActivatedEvent("plain", "test", new Date())]);
            expect(appended.position).toBe(events.length + 1);
        });

        test("replaying every stream yields exactly the former table state", async () => {
            await migrateToLatest();
            const view = new TableViewService(new DatabaseEventStore(db()));

            const replayed = JSON.parse(JSON.stringify(await view.getAllTables()));

            expect(replayed).toHaveLength(tables.length);
            expect(replayed).toEqual(expect.arrayContaining(tables.map(table => ({
                id: table.id,
                name: table.name,
                shape: table.shape,
                minCapacity: table.minCapacity,
                maxCapacity: table.maxCapacity,
                isCommunityTable: table.communityTable,
                isActive: table.isActive,
                setupStatus: table.setupStatus
            }))));
        });

        test("every stream starts with a complete TABLE_CREATED and has gapless versions", async () => {
            for (const table of tables) {
                const history = await historyOf(table.id);
                expect(history[0]).toMatchObject({eventType: "TABLE_CREATED", version: 1});
                expect(Object.keys(history[0].payload).sort()).toEqual(
                    ["communityTable", "isActive", "maxCapacity", "minCapacity", "name", "setupStatus", "shape"]
                );
                expect(history.map(event => event.version)).toEqual(history.map((_event, index) => index + 1));
            }
        });

        test("a table without history gets its current state as TABLE_CREATED", async () => {
            expect(await historyOf("plain")).toEqual([expect.objectContaining({
                eventType: "TABLE_CREATED",
                createdBy: "migration",
                payload: {name: "Ohne Historie", shape: "square", minCapacity: 2, maxCapacity: 4, communityTable: false, isActive: true, setupStatus: "SET_UP"}
            })]);
        });

        test("a leading TABLE_STATUS_INITIALIZED becomes TABLE_CREATED with the reconstructed initial state", async () => {
            expect(await historyOf("initialized")).toEqual([
                expect.objectContaining({
                    eventType: "TABLE_CREATED", version: 1, createdBy: "system", reason: "UNKNOWN",
                    payload: {name: "Initialisiert", shape: "round", minCapacity: 1, maxCapacity: 8, communityTable: true, isActive: true, setupStatus: "UNKNOWN"}
                }),
                expect.objectContaining({eventType: "TABLE_SETUP_STATUS_CHANGED", version: 2, reason: "RESTORED", payload: {oldSetupStatus: "UNKNOWN", newSetupStatus: "SET_UP"}}),
                expect.objectContaining({eventType: "TABLE_DEACTIVATED", version: 3, reason: "RENOVATION"})
            ]);
        });

        test("a stream without initial event gets a TABLE_CREATED in front and is renumbered", async () => {
            expect(await historyOf("uninitialized")).toEqual([
                expect.objectContaining({
                    eventType: "TABLE_CREATED", version: 1, createdBy: "migration",
                    payload: expect.objectContaining({isActive: true, setupStatus: "STORED"})
                }),
                expect.objectContaining({eventType: "TABLE_DEACTIVATED", version: 2, reason: "BROKEN"}),
                expect.objectContaining({eventType: "TABLE_ACTIVATED", version: 3, reason: "MANUAL_UPDATE"}),
                expect.objectContaining({
                    eventType: "TABLE_SETUP_STATUS_CHANGED", version: 4,
                    payload: {oldSetupStatus: "STORED", newSetupStatus: "BROKEN", note: "Leg unstable"}
                })
            ]);
        });

        test("a stream that drifted from the table row is reconciled by appended events", async () => {
            expect(await historyOf("drifted")).toEqual([
                expect.objectContaining({
                    eventType: "TABLE_CREATED", version: 1,
                    payload: expect.objectContaining({isActive: true, setupStatus: "SET_UP"})
                }),
                expect.objectContaining({eventType: "TABLE_DEACTIVATED", version: 2, createdBy: "migration"}),
                expect.objectContaining({
                    eventType: "TABLE_SETUP_STATUS_CHANGED", version: 3, createdBy: "migration",
                    payload: {oldSetupStatus: "SET_UP", newSetupStatus: "STORED"}
                })
            ]);
        });

        test("keeps reservations and tasks linked to their tables", async () => {
            await expect(db().reservationTable.findMany()).resolves.toEqual([{reservationId: "r1", tableId: "initialized"}]);
            await expect(db().reservationTaskTable.findMany()).resolves.toEqual([{taskId: "task1", tableId: "drifted"}]);
            await expect(db().table.findMany({orderBy: {id: "asc"}})).resolves.toEqual(
                tables.map(table => ({id: table.id})).sort((left, right) => left.id.localeCompare(right.id))
            );
        });

        test("the migrated streams accept new events", async () => {
            await migrateToLatest();
            const eventStore = new DatabaseEventStore(db());
            const view = new TableViewService(eventStore);

            const [event] = await new TableService(eventStore, view).updateTable("uninitialized", {name: "Neuer Name", isActive: true, reason: "Umbenannt"});

            expect(event).toMatchObject({eventType: "TABLE_NAME_CHANGED", version: 5});
            await expect(view.getTableById("uninitialized")).resolves.toMatchObject({name: "Neuer Name", setupStatus: "BROKEN"});
        });
    });
});

describe("migration to the reservation status", () => {
    const STATUS_MIGRATION = "20261218100000_reservation_status";
    const adminUrl = databaseUrl("postgres");
    let database: string;

    beforeEach(async () => {
        database = `migration_test_${randomUUID().split("-").join("")}`;
        await withClient(adminUrl, client => client.query(`CREATE DATABASE "${database}"`));
    });

    afterEach(async () => {
        await withClient(adminUrl, client => client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`));
    });

    test("confirms existing reservations and starts new ones as pending", async () => {
        const rows = await withClient(databaseUrl(database), async client => {
            await applyMigrations(client, MIGRATIONS.filter(name => name < STATUS_MIGRATION));
            await client.query(`INSERT INTO "Reservation" ("id", "at", "name", "email", "quantity") VALUES ('existing', now(), 'Alt', 'alt@example.com', 2)`);
            await applyMigrations(client, [STATUS_MIGRATION]);
            await client.query(`INSERT INTO "Reservation" ("id", "at", "name", "email", "quantity") VALUES ('new', now(), 'Neu', 'neu@example.com', 2)`);
            return client.query(`SELECT "id", "status" FROM "Reservation" ORDER BY "id"`);
        });

        expect(rows.rows).toEqual([{id: "existing", status: "CONFIRMED"}, {id: "new", status: "PENDING"}]);
    });
});
