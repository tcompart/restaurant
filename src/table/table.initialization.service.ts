import Table from "./table";
import TableService from "./table.service";
import {EventStore} from "./history/event.repository";
import {TableView, TableViewService} from "./history/table.view.service";

/** Imports the configured inventory as TABLE_CREATED events, but only into an empty event store. */
export default class TableInitializationService {
    private readonly tableView: TableView;
    private readonly tableService: TableService;

    constructor(eventStore: EventStore) {
        this.tableView = new TableViewService(eventStore);
        this.tableService = new TableService(eventStore, this.tableView);
    }

    async initializeTables(tables: Table[]): Promise<void> {
        if (tables.length > 0 && (await this.tableView.getAllTables()).length === 0) {
            await this.tableService.createTables(tables, "initialization");
        }
    }
}
