import {TableRepository} from "./table.repository";
import Table from "./table";
import {Configuration} from "../reservation/configuration";

export default class TableService {
    private readonly tableRepository: TableRepository;
    private readonly configuration: Configuration;

    constructor(tableRepository: TableRepository, configuration: Configuration) {
        this.tableRepository = tableRepository;
        this.configuration = configuration;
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

    async getTables(): Promise<Table[]> {
        return this.tableRepository.getAll();
    }

}