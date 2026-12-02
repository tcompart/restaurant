import {InMemoryTableRepository} from "./table.repository";
import {TableDto} from "./table";
import TableInitializationService from "./table.initialization.service";

describe("table inventory initialization", () => {
    test("imports configured tables into an empty repository", async () => {
        const repository = new InMemoryTableRepository();
        const service = new TableInitializationService(repository);
        const tables = [
            new TableDto({minCapacity: 2, maxCapacity: 4, name: "Fenster", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP"}),
            new TableDto({minCapacity: 1, maxCapacity: 8, name: "Rund", communityTable: true, shape: "round", isActive: false, setupStatus: "STORED"})
        ];

        await service.initializeTables(tables);
        await service.initializeTables(tables);

        expect(await repository.getAll()).toMatchObject([
            {name: "Fenster", minCapacity: 2, maxCapacity: 4, isCommunityTable: false, setupStatus: "SET_UP"},
            {name: "Rund", minCapacity: 1, maxCapacity: 8, isCommunityTable: true, isActive: false, setupStatus: "STORED"}
        ]);
        await repository.deleteAll();
        await service.initializeTables(tables);
        expect(await repository.getAll()).toHaveLength(2);
    });

    test("does not replace an existing inventory", async () => {
        const repository = new InMemoryTableRepository();
        await repository.upsert(new TableDto({minCapacity: 1, maxCapacity: 2, name: "Bestand"}));
        await new TableInitializationService(repository).initializeTables([new TableDto({minCapacity: 1, maxCapacity: 4, name: "Import"})]);

        expect(await repository.getAll()).toMatchObject([{name: "Bestand"}]);
    });

    test("does not write an empty configuration", async () => {
        const repository = new InMemoryTableRepository();
        const createMany = jest.spyOn(repository, "createMany");
        await new TableInitializationService(repository).initializeTables([]);
        expect(createMany).not.toHaveBeenCalled();
    });

    test("propagates read and import errors", async () => {
        const repository = new InMemoryTableRepository();
        const service = new TableInitializationService(repository);
        const failure = new Error("Database unavailable");
        jest.spyOn(repository, "getAll").mockRejectedValueOnce(failure);
        await expect(service.initializeTables([new TableDto({})])).rejects.toBe(failure);
        jest.spyOn(repository, "createMany").mockRejectedValueOnce(failure);
        await expect(service.initializeTables([new TableDto({})])).rejects.toBe(failure);
    });
});
