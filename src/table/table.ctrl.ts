import Table from "./table";
import TableService from "./table.service";
import {InMemoryReservationRepository, ReservationRepository} from "../reservation/reservation.repository";
import {EventStore, InMemoryEventStore} from "./history/event.repository";
import {TableViewService} from "./history/table.view.service";
import {Duration} from "dayjs/plugin/duration";
import {DEFAULT_SEATING_DURATION} from "../configuration/configuration";

interface TableChangeRequest {
    tableId: string;
    name: string;
    isActive: boolean;
    reason: string;
    tableStatus?: string;
    communityTable?: boolean;
}

export class TableController {
    private readonly _service: TableService;

    constructor(
        eventStore: EventStore = new InMemoryEventStore(),
        reservationRepository: ReservationRepository = new InMemoryReservationRepository(),
        seatingDuration: Duration = DEFAULT_SEATING_DURATION
    ) {
        this._service = new TableService(eventStore, new TableViewService(eventStore), reservationRepository, seatingDuration);
    }

    getAllTables(): Promise<Table[]> {
        return this._service.getAllTables();
    }

    async changeTableStatus({tableId, name, isActive, reason, tableStatus, communityTable}: TableChangeRequest): Promise<Table> {
        await this._service.updateTable(tableId, {name, isActive, reason, setupStatus: tableStatus, communityTable});
        return this._service.getTableById(tableId);
    }
}
