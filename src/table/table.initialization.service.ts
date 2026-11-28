import Table from "./table";
import {TableRepository} from "./table.repository";

export default class TableInitializationService {
    constructor(private readonly repository: TableRepository) {}

    async initializeTables(tables: Table[]): Promise<void> {
        if ((await this.repository.getAll()).length === 0 && tables.length > 0) {
            await this.repository.createMany(tables);
        }
    }
}
