import {TableRepository} from "./table.repository";
import Table from "./table";
import {TableSetupStatus} from "@prisma/client";
import {Configuration} from "../configuration/configuration";
import {ReservationRepository} from "../reservation/reservation.repository";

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

    constructor(
        tableRepository: TableRepository,
        configuration: Configuration,
        reservationRepository: ReservationRepository | undefined
    ) {
        this.tableRepository = tableRepository;
        this.configuration = configuration;
        this.reservationRepository = reservationRepository;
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

    async updateTable(tableId: string, requestBody: { name: string; isActive: boolean; setupStatus?: string; reason: string }) {
        const table = await this.getTableById(tableId);
        if (!requestBody.reason || requestBody.reason.trim() === "") {
            throw new Error("Reason is required");
        }
        table.name = requestBody.name;
        table.isActive = requestBody.isActive;
        if (requestBody.setupStatus !== undefined) {
            if (!isTableSetupStatus(requestBody.setupStatus)) {
                throw new Error(`Unsupported table setup status: ${requestBody.setupStatus}`);
            }
            table.setupStatus = requestBody.setupStatus;
        }
        await this.tableRepository.upsert(table);
    }
}