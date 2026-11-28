import {Configuration, Default} from "../reservation/configuration";
import Table from "./table";
import {TableRepository} from "./table.repository";
import TableService from "./table.service";

export class TableController {
    private readonly _service: TableService;
    private readonly _configuration: Configuration;

    constructor(db: TableRepository, configuration: Configuration = new Default()) {
        this._service = new TableService(db, configuration);
        this._configuration = configuration;
    }

    getTables(): Promise<Table[]> {
        return this._service.getTables();
    }
}