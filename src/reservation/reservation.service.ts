import {ReservationDTO} from "./reservation.dto";
import {Identifiable, ReservationImpl} from "./reservation.impl";
import Table from "../table/table";
import {Seating} from "./seating";
import {TableNotAvailableError, TooManyReservationError} from "./errorHandling";
import {ReservationRepository} from "./reservationRepository";
import MaitreDeSalle from "./maitreDeSalle";
import {Configuration} from "./configuration";
import {TableRepository} from "../table/table.repository";
import {Reservation} from "./reservation";
import {ReservationTaskRepository} from "../table/reservation.task.repository";
import {ReservationTaskType} from "../table/reservationTask";

export default class ReservationService {
    private readonly _repository: ReservationRepository;
    private readonly _tableRepository: TableRepository;
    private readonly _configuration: Configuration;
    private readonly _taskRepository: ReservationTaskRepository;

    constructor(
        repo: ReservationRepository,
        tableRepo: TableRepository,
        configuration: Configuration,
        taskRepository: ReservationTaskRepository
    ) {
        this._repository = repo;
        this._tableRepository = tableRepo;
        this._configuration = configuration;
        this._taskRepository = taskRepository;
    }

    validateReservation(input: ReservationDTO): ReservationImpl {
        return new ReservationImpl(input.at, input.email, input.name, input.quantity);
    }

    async getReservations(from: Date, to: Date) {
        return await this._repository.read(from, to);
    }

    async isAvailable(at: Date, quantity: number): Promise<boolean> {
        const reservations = await this._repository.read(at);
        return (await this.getMaitreDeSalle()).isAvailable(at, reservations, quantity);
    }
    async checkAvailability(fromDate: Date, toDate: Date, quantity: number): Promise<Date[]> {
        // Adjust the range by the seating duration to account for overlapping reservations
        const durationMs = this.getSeatingDuration().asMilliseconds();
        const reservations = await this._repository.read(
            new Date(fromDate.getTime() - durationMs),
            new Date(toDate.getTime() + durationMs)
        );
        return (await this.getMaitreDeSalle()).getAvailableDates(fromDate, toDate, reservations, quantity);
    }

    async applyReservation(reservation: ReservationImpl): Promise<Identifiable> {
        const maitreDeSalle = await this.getMaitreDeSalle();
        const reservations = await this._repository.read(reservation.at);

        if (!maitreDeSalle.willAccept(reservation.at, reservations, reservation)) {
            throw new TooManyReservationError();
        }

        const availableTables = maitreDeSalle.findAvailableTables(reservation.at, reservation.quantity, reservations);

        const selectedTable = availableTables[0];
        if (!selectedTable) {
            throw new TooManyReservationError();
        }

        const seating = new Seating(reservation, this.getSeatingDuration());
        await this.reserve(availableTables, seating, reservation.at);
        await this.createSystemTasksForReservation(reservation, availableTables);
        return reservation;
    }

    private async createSystemTasksForReservation(
        reservation: ReservationImpl,
        tables: (Table & {id: string})[]
    ): Promise<void> {
        const tasks: {taskType: ReservationTaskType; reason: string; tableIds: string[]}[] = [];

        const storedTableIds = tables
            .filter(table => table.setupStatus === "STORED")
            .map(table => table.id);
        if (storedTableIds.length > 0) {
            tasks.push({
                taskType: "PREPARE_TABLE",
                reason: "Table is stored and must be prepared before seating",
                tableIds: storedTableIds
            });
        }

        const unknownTableIds = tables
            .filter(table => table.setupStatus === "UNKNOWN")
            .map(table => table.id);
        if (unknownTableIds.length > 0) {
            tasks.push({
                taskType: "CLARIFY_TABLE_STATUS",
                reason: "Table setup status is unknown and must be clarified",
                tableIds: unknownTableIds
            });
        }

        if (tables.length > 1) {
            tasks.push({
                taskType: "PREPARE_COMBINATION",
                reason: "Multiple tables are required for this reservation",
                tableIds: tables.map(table => table.id)
            });
        }

        await Promise.all(tasks.map(task => this._taskRepository.create({
            reservationId: reservation.id,
            tableIds: [...new Set(task.tableIds)],
            taskType: task.taskType,
            reason: task.reason,
            dueAt: new Date(reservation.at),
            createdBy: "system"
        })));
    }

    async reserve(remainingTables: Table[] & {id: string}[], seating: Seating, at: Date): Promise<void> {
        const maitreDeSalle = await this.getMaitreDeSalle();
        const tableIds = (remainingTables).map(table => ({tableId: table.id}));
        const decidingFunction = (existing: Reservation[]) => {
            const availableTables = maitreDeSalle.findAvailableTables(at, seating.quantity, existing, remainingTables);
            if (availableTables.length === 0) {
                return null;
            }
            const reservation = seating.reservation;
            return {
                id: reservation.id, // keep the same id to ensure atomicity
                at: at.toISOString(),
                email: reservation.email,
                name: reservation.name,
                quantity: reservation.quantity,
                tables: tableIds
            };
        };
        const ok = await this._repository.reserveAtomically(tableIds, at, decidingFunction);

        if (!ok) throw new TableNotAvailableError(`Unable to find table(s) for ${seating.quantity} people at ${at.toISOString()}`);
    }

    private async getMaitreDeSalle(): Promise<MaitreDeSalle> {
        const tables = await this._tableRepository.getActiveAndAvailableTables();
        return new MaitreDeSalle(
            this._configuration.opens,
            this._configuration.lastSeating,
            this.getSeatingDuration(),
            tables,
        );
    }

    private getSeatingDuration() {
        return this._configuration.seatingDuration;
    }
}