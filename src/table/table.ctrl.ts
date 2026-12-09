import {Configuration, Default} from "../configuration/configuration";
import Table from "./table";
import {TableRepository} from "./table.repository";
import TableService from "./table.service";
import {InMemoryReservationRepository, ReservationRepository} from "../reservation/reservation.repository";

interface TableChangeRequest {
    tableId: string;
    name: string;
    isActive: boolean;
    reason: string;
    tableStatus?: string;
}

export class TableController {
    private readonly _service: TableService;
    private readonly _configuration: Configuration;

    constructor(
        tableRepository: TableRepository,
        reservationRepository: ReservationRepository = new InMemoryReservationRepository(),
        configuration: Configuration = new Default()
    ) {
        this._service = new TableService(tableRepository, configuration, reservationRepository);
        this._configuration = configuration;
    }

    getAllTables(): Promise<Table[]> {
        return this._service.getAllTables();
    }

    async changeTableStatus({tableId, name, isActive, reason, tableStatus}: TableChangeRequest): Promise<Table> {
        await this._service.updateTable(tableId, {name, isActive, reason, setupStatus: tableStatus});
        return this._service.getTableById(tableId);
    }

}