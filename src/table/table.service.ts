import {TableRepository} from "./table.repository";
import Table from "./table";
import {TableHistoryReasonCode, TableSetupStatus} from "@prisma/client";
import {Configuration} from "../configuration/configuration";
import {
    createTableActivatedEvent,
    createTableDeactivatedEvent,
    createTableSetupStatusChangedEvent
} from "./history/event";
import {WriteEventStore} from "./history/event.repository";
import {ReservationRepository} from "../reservation/reservation.repository";
import {TableDeactivationBlockedError} from "../error/errorHandling";

export type DeactivationPreviewItem = {
    reservationId?: string;
    at: Date | string;
    name: string;
    quantity: number;
};

export type DeactivationPreview = {
    tableId: string;
    affectedReservations: DeactivationPreviewItem[];
};

function isTableSetupStatus(value: unknown): value is TableSetupStatus {
    return typeof value === "string" && Object.values(TableSetupStatus).includes(value as TableSetupStatus);
}

export default class TableService {
    private readonly tableRepository: TableRepository;
    private readonly configuration: Configuration;
    private readonly reservationRepository?: ReservationRepository;
    private readonly writeEventStore?: WriteEventStore;

    constructor(
        tableRepository: TableRepository,
        configuration: Configuration,
        reservationRepository: ReservationRepository | undefined,
        eventStore?: WriteEventStore | undefined
    ) {
        this.tableRepository = tableRepository;
        this.configuration = configuration;
        this.reservationRepository = reservationRepository;
        this.writeEventStore = eventStore;
    }

    async saveTable(table: Table): Promise<Table> {
        if (!table.name || table.name.trim() === "") {
            throw new Error("Table name is required");
        }
        if (table.minCapacity < 1) {
            throw new Error("Table must have at least one seat");
        }
        if (table.maxCapacity < table.minCapacity) {
            throw new Error("Table max capacity cannot be less than min capacity");
        }
        return this.tableRepository.upsert(table);
    }

    async getAllTables(): Promise<Table[]> {
        return this.tableRepository.getAll();
    }

    async prepareDeactivation(tableId: string, from: Date = new Date()): Promise<DeactivationPreview> {
        const table = await this.tableRepository.getById(tableId);
        if (!table) {
            throw new Error(`Table ${tableId} not found`);
        }

        if (!this.reservationRepository) {
            return {tableId, affectedReservations: []};
        }

        // MVP horizon: enough for operational planning without introducing pagination yet.
        const lookAhead = new Date(from.getTime() + 1000 * 60 * 60 * 24 * 365);
        const reservations = await this.reservationRepository.read(from, lookAhead);
        const affectedReservations = reservations
            .filter(reservation => (reservation.tables ?? []).some(link => link.tableId === tableId))
            .map(reservation => ({
                reservationId: reservation.id,
                at: reservation.at,
                name: reservation.name,
                quantity: reservation.quantity
            }))
            .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

        return {tableId, affectedReservations};
    }

    async getTableById(tableId: string) {
        const table = await this.tableRepository.getById(tableId);
        if (!table) {
            throw new Error(`Table ${tableId} not found`);
        }
        return table;
    }

    async updateTable(tableId: string, requestBody: {
        name: string;
        isActive: boolean;
        setupStatus?: string;
        reason: string
    }) {
        const table = await this.getTableById(tableId);
        if (!requestBody.reason || requestBody.reason.trim() === "") {
            throw new Error("Reason is required");
        }
        table.name = requestBody.name;
        const isActiveChanged = table.isActive !== requestBody.isActive;
        const setupStatusChanged = requestBody.setupStatus !== undefined && table.setupStatus !== requestBody.setupStatus;
        if (isActiveChanged) {
            await this.writeTableChangedEvent(tableId, requestBody);
            table.isActive = requestBody.isActive;
        }
        if (setupStatusChanged) {
            if (!isTableSetupStatus(requestBody.setupStatus)) {
                throw new Error(`Unsupported table setup status: ${requestBody.setupStatus}`);
            }
            const oldSetupStatus = table.setupStatus;
            table.setupStatus = requestBody.setupStatus;
            await this.writeTableSetupChangedEvent(tableId, oldSetupStatus, requestBody);
        }
        await this.tableRepository.upsert(table);
    }

    private async writeTableSetupChangedEvent(tableId: string, oldSetupStatus: TableSetupStatus, requestBody: {
        name: string;
        isActive: boolean;
        setupStatus?: string;
        reason: string
    }) {
        if (this.writeEventStore && isTableSetupStatus(requestBody.setupStatus)) {
            await this.writeEventStore.appendEvent(
                createTableSetupStatusChangedEvent(
                    tableId,
                    "system",
                    new Date(),
                    {oldSetupStatus, newSetupStatus: requestBody.setupStatus},
                    this.mapToTableHistoryReasonCode(requestBody.reason)
                )
            );
        }
    }

    private async writeTableChangedEvent(tableId: string, requestBody: {
        name: string;
        isActive: boolean;
        setupStatus?: string;
        reason: string
    }) {
        if (!requestBody.isActive) {
            const deactivationPreview = await this.prepareDeactivation(tableId);
            if (deactivationPreview.affectedReservations.length > 0) {
                throw new TableDeactivationBlockedError(
                    `Cannot deactivate table ${tableId} because it has ${deactivationPreview.affectedReservations.length} affected reservations`
                );

            }
            if (this.writeEventStore) {
                await this.writeEventStore.appendEvent(
                    createTableDeactivatedEvent(
                        tableId,
                        "system",
                        new Date(),
                        this.mapToTableHistoryReasonCode(requestBody.reason)
                    )
                );
            }
        } else if (this.writeEventStore) {
            await this.writeEventStore.appendEvent(
                createTableActivatedEvent(
                    tableId,
                    "system",
                    new Date(),
                    TableHistoryReasonCode.MANUAL_UPDATE
                )
            );
        }
    }

    private mapToTableHistoryReasonCode(reason: string): TableHistoryReasonCode {
        switch (reason) {
            case "missing":
                return TableHistoryReasonCode.MISSING;
            case "storage":
                return TableHistoryReasonCode.SEASONAL_STORAGE
            case "restored":
                return TableHistoryReasonCode.RESTORED
            case "renovation":
                return TableHistoryReasonCode.RENOVATION;
            default:
                return TableHistoryReasonCode.MANUAL_UPDATE;
        }
    }
}