import {TableRepository} from "./table.repository";
import Table from "./table";
import {TableSetupStatus} from "@prisma/client";
import {ReservationTaskEntity, ReservationTaskStatus, ReservationTaskType} from "../reservationTask/reservationTask";
import {ListReservationTaskFilter, ReservationTaskRepository} from "../reservationTask/reservation.task.repository";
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

const TASK_COMPLETION_RULES: Partial<Record<ReservationTaskType, (tables: (Table | null)[]) => string | null>> = {
    CLARIFY_TABLE_STATUS: (tables) =>
        tables.some(table => table?.setupStatus === "UNKNOWN")
            ? "Cannot complete clarification task while table status is UNKNOWN"
            : null,
    PREPARE_TABLE: (tables) =>
        tables.some(table => table?.setupStatus !== "SET_UP")
            ? "Cannot complete preparation task while table status is not SET_UP"
            : null,
};

export default class TableService {
    private readonly tableRepository: TableRepository;
    private readonly configuration: Configuration;
    private readonly reservationRepository?: ReservationRepository;
    private readonly taskRepository: ReservationTaskRepository;

    constructor(
        tableRepository: TableRepository,
        configuration: Configuration,
        reservationRepository: ReservationRepository | undefined,
        taskRepository: ReservationTaskRepository
    ) {
        this.tableRepository = tableRepository;
        this.configuration = configuration;
        this.reservationRepository = reservationRepository;
        this.taskRepository = taskRepository;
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

    async listTasks(filter?: { status?: ReservationTaskStatus; from?: string; to?: string }): Promise<ReservationTaskEntity[]> {
        const listFilter: ListReservationTaskFilter = {};
        if (filter?.status) listFilter.status = filter.status;
        if (filter?.from) {
            const from = new Date(filter.from);
            if (Number.isNaN(from.getTime())) throw new Error("from must be a valid ISO date");
            listFilter.from = from;
        }
        if (filter?.to) {
            const to = new Date(filter.to);
            if (Number.isNaN(to.getTime())) throw new Error("to must be a valid ISO date");
            listFilter.to = to;
        }
        return this.taskRepository.list(listFilter);
    }

    async completeTask(taskId: string): Promise<ReservationTaskEntity> {
        const task = (await this.taskRepository.list()).find(item => item.id === taskId);
        if (!task) {
            throw new Error("Task not found or already done");
        }

        await this.assertCompletionPreconditions(task);

        const completed = await this.taskRepository.complete(taskId, undefined);
        if (!completed) {
            throw new Error("Task not found or already done");
        }
        return completed;
    }

    private async assertCompletionPreconditions(task: ReservationTaskEntity): Promise<void> {
        const rule = TASK_COMPLETION_RULES[task.taskType];
        if (!rule) {
            return;
        }
        const tables = await Promise.all(task.tableIds.map(tableId => this.tableRepository.getById(tableId)));
        const error = rule(tables);
        if (error) {
            throw new Error(error);
        }
    }
}