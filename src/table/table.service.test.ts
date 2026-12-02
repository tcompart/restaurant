import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {Configuration} from "../reservation/configuration";
import {TimeOfDay} from "../reservation/timeOfDay";
import {TableDto, TableEntity} from "./table";
import {TableRepository} from "./table.repository";
import TableService from "./table.service";

dayjs.extend(duration);

describe("TableService", () => {
    let repository: jest.Mocked<TableRepository>;
    let service: TableService;

    beforeEach(() => {
        repository = {
            upsert: jest.fn(),
            getAll: jest.fn(),
            getById: jest.fn(),
            deleteAll: jest.fn(),
            createMany: jest.fn()
        };
        const configuration: Configuration = {
            tables: [],
            opens: new TimeOfDay(8),
            lastSeating: new TimeOfDay(20, 30),
            seatingDuration: dayjs.duration({minutes: 100})
        };
        service = new TableService(repository, configuration);
    });

    test("saves a valid table and returns the repository result", async () => {
        const input = new TableDto({minCapacity: 2, maxCapacity: 4, name: "Fenster", communityTable: false, shape: "square", isActive: true, setupStatus: "UNKNOWN"});
        const saved = new TableEntity(2, 4, "Fenster", false, "square", true, "UNKNOWN");
        repository.upsert.mockResolvedValue(saved);

        await expect(service.saveTable(input)).resolves.toBe(saved);
        expect(repository.upsert).toHaveBeenCalledTimes(1);
        expect(repository.upsert).toHaveBeenCalledWith(input);
    });

    test.each([
        ["empty name", new TableDto({minCapacity: 1, maxCapacity: 4, name: ""}), "Table name is required"],
        ["whitespace name", new TableDto({minCapacity: 1, maxCapacity: 4, name: "   "}), "Table name is required"],
        ["zero minimum", new TableDto({minCapacity: 0, maxCapacity: 4, name: "Tisch"}), "Table must have at least one seat"],
        ["negative minimum", new TableDto({minCapacity: -1, maxCapacity: 4, name: "Tisch"}), "Table must have at least one seat"],
        ["maximum below minimum", new TableDto({minCapacity: 4, maxCapacity: 2, name: "Tisch"}), "Table max capacity cannot be less than min capacity"]
    ])("rejects %s without writing", async (_description, table, message) => {
        await expect(service.saveTable(table)).rejects.toThrow(message);
        expect(repository.upsert).not.toHaveBeenCalled();
    });

    test("returns the tables supplied by the repository", async () => {
        const tables = [new TableEntity(1, 2, "Tisch", false, "round", true, "SET_UP")];
        repository.getAll.mockResolvedValue(tables);

        await expect(service.getTables()).resolves.toBe(tables);
        expect(repository.getAll).toHaveBeenCalledTimes(1);
    });

    test("propagates errors when saving", async () => {
        const failure = new Error("Database unavailable");
        repository.upsert.mockRejectedValue(failure);

        await expect(service.saveTable(new TableDto({minCapacity: 1, maxCapacity: 2, name: "Tisch"}))).rejects.toBe(failure);
    });

    test("propagates errors when loading tables", async () => {
        const failure = new Error("Database unavailable");
        repository.getAll.mockRejectedValue(failure);

        await expect(service.getTables()).rejects.toBe(failure);
    });

});
