import Table, {isTableSetupStatus, TableDto} from "./table";
import {
    createTableActivatedEvent,
    createTableCreatedEventFrom,
    createTableDeactivatedEvent,
    createTableNameChangedEvent,
    createTableSetupStatusChangedEvent,
    createTableStateChangedEvent,
    TableHistoryEvent,
    toTableState
} from "./history/event";
import {EventStore} from "./history/event.repository";
import {ReservationRepository} from "../reservation/reservation.repository";
import {TableChangeBlockedError} from "../error/errorHandling";
import {TableView} from "./history/table.view.service";
import {Duration} from "dayjs/plugin/duration";
import {DEFAULT_SEATING_DURATION} from "../configuration/configuration";

export type DeactivationPreviewItem = {
    reservationId?: string;
    at: Date | string;
    userId: string;
    quantity: number;
};

export type DeactivationPreview = {
    tableId: string;
    affectedReservations: DeactivationPreviewItem[];
};

export type TableUpdateCommand = {
    name: string;
    isActive: boolean;
    setupStatus?: string;
    communityTable?: boolean;
    reason: string;
};

type EventDecision = (table: Table, command: TableUpdateCommand, now: Date) => TableHistoryEvent | undefined;
const MAX_TEXT_LENGTH = 255;

const SYSTEM = "system";

const decideNameChange: EventDecision = (table, {name, reason}, now) =>
    table.name === name
        ? undefined
        : createTableNameChangedEvent(table.id, SYSTEM, now, {oldName: table.name, newName: name}, reason);

const decideStateChange: EventDecision = (table, {communityTable, reason}, now) =>
    communityTable === undefined || table.isCommunityTable === communityTable
        ? undefined
        : createTableStateChangedEvent(table.id, SYSTEM, now, {
            oldState: toTableState(table.isCommunityTable),
            newState: toTableState(communityTable)
        }, reason);

const decideActivityChange: EventDecision = (table, {isActive, reason}, now) => {
    if (table.isActive === isActive) {
        return undefined;
    }
    return isActive
        ? createTableActivatedEvent(table.id, SYSTEM, now, reason)
        : createTableDeactivatedEvent(table.id, SYSTEM, now, reason);
};

const decideSetupStatusChange: EventDecision = (table, {setupStatus, reason}, now) =>
    !isTableSetupStatus(setupStatus) || table.setupStatus === setupStatus
        ? undefined
        : createTableSetupStatusChangedEvent(table.id, SYSTEM, now, {
            oldSetupStatus: table.setupStatus,
            newSetupStatus: setupStatus
        }, reason);

const EVENT_DECISIONS: ReadonlyArray<EventDecision> = [
    decideNameChange,
    decideStateChange,
    decideActivityChange,
    decideSetupStatusChange
];

function validateName(name: string | undefined): void {
    if (!name || name.trim() === "") {
        throw new Error("Table name is required");
    }
    if (name.length > MAX_TEXT_LENGTH) {
        throw new Error(`Table name must not exceed ${MAX_TEXT_LENGTH} characters`);
    }
}

function validateNewTable(table: Table): void {
    validateName(table.name);
    if (!table.shape || table.shape.trim() === "" || table.shape.length > MAX_TEXT_LENGTH) {
        throw new Error("Table shape is required");
    }
    if (table.minCapacity < 1) {
        throw new Error("Table must have at least one seat");
    }
    if (table.maxCapacity < table.minCapacity) {
        throw new Error("Table max capacity cannot be less than min capacity");
    }
    if (!isTableSetupStatus(table.setupStatus)) {
        throw new Error(`Unsupported table setup status: ${table.setupStatus}`);
    }
    if (![table.width, table.depth, table.height].every(value => Number.isSafeInteger(value) && value > 0)) {
        throw new Error("Table dimensions must be positive integers in cm");
    }
    if (table.shape === "round" && table.width !== table.depth) {
        throw new Error("Round tables must have equal width and depth");
    }
}

export default class TableService {
    constructor(
        private readonly eventStore: EventStore,
        private readonly tableView: TableView,
        private readonly reservationRepository?: ReservationRepository,
        private readonly seatingDuration: Duration = DEFAULT_SEATING_DURATION
    ) {}

    async createTable(table: Table, createdBy = SYSTEM): Promise<Table> {
        const [created] = await this.createTables([table], createdBy);
        return created;
    }

    async createTables(tables: Table[], createdBy = SYSTEM): Promise<Table[]> {
        tables.forEach(validateNewTable);
        await this.eventStore.append(tables.map(table => createTableCreatedEventFrom(table, createdBy)));
        return tables.map(table => new TableDto({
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
            setupStatus: table.setupStatus
        }));
    }

    async getAllTables(): Promise<Table[]> {
        return this.tableView.getAllTables();
    }

    async getTableById(tableId: string): Promise<Table> {
        return this.tableView.getTableById(tableId);
    }

    async prepareDeactivation(tableId: string, from: Date = new Date()): Promise<DeactivationPreview> {
        await this.tableView.getTableById(tableId);

        if (!this.reservationRepository) {
            return {tableId, affectedReservations: []};
        }

        // MVP horizon: enough for operational planning without introducing pagination yet.
        const inProgressSince = new Date(from.getTime() - this.seatingDuration.asMilliseconds());
        const lookAhead = new Date(from.getTime() + 1000 * 60 * 60 * 24 * 365);
        const reservations = await this.reservationRepository.read(inProgressSince, lookAhead);
        const affectedReservations = reservations
            .filter(reservation => (reservation.tables ?? []).some(link => link.tableId === tableId))
            .map(reservation => ({
                reservationId: reservation.id,
                at: reservation.at,
                userId: reservation.userId,
                quantity: reservation.quantity
            }))
            .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

        return {tableId, affectedReservations};
    }

    async updateTable(tableId: string, command: TableUpdateCommand): Promise<TableHistoryEvent[]> {
        const {table, version} = await this.tableView.getVersionedTableById(tableId);
        if (!command.reason || command.reason.trim() === "") {
            throw new Error("Reason is required");
        }
        validateName(command.name);
        if (command.setupStatus !== undefined && !isTableSetupStatus(command.setupStatus)) {
            throw new Error(`Unsupported table setup status: ${command.setupStatus}`);
        }

        const events = this.decideEvents(table, command);
        if (events.some(event => event.eventType === "TABLE_DEACTIVATED")) {
            await this.assertNoAffectedReservations(tableId, "deactivate");
        }
        if (events.some(event => event.eventType === "TABLE_STATE_CHANGED")) {
            await this.assertNoAffectedReservations(tableId, "change the state of");
        }
        return this.eventStore.append(events, version);
    }

    private decideEvents(table: Table, command: TableUpdateCommand): TableHistoryEvent[] {
        const now = new Date();
        return EVENT_DECISIONS
            .map(decide => decide(table, command, now))
            .filter((event): event is TableHistoryEvent => event !== undefined);
    }

    private async assertNoAffectedReservations(tableId: string, change: string): Promise<void> {
        const {affectedReservations} = await this.prepareDeactivation(tableId);
        if (affectedReservations.length > 0) {
            throw new TableChangeBlockedError(
                `Cannot ${change} table ${tableId} because it has ${affectedReservations.length} affected reservations`
            );
        }
    }
}
