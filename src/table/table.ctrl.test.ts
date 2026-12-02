import dayjs from "dayjs";
import duration from "dayjs/plugin/duration";
import {Configuration} from "../reservation/configuration";
import {TimeOfDay} from "../reservation/timeOfDay";
import {TableController} from "./table.ctrl";
import {InMemoryTableRepository} from "./table.repository";
import {TableDto} from "./table";

dayjs.extend(duration);

describe("TableController", () => {
    test("returns tables from the repository using the supplied configuration", async () => {
        const repository = new InMemoryTableRepository();
        const stored = await repository.upsert(new TableDto({minCapacity: 1, maxCapacity: 4, name: "Fenster"}));
        const configuration: Configuration = {
            tables: [new TableDto({minCapacity: 1, maxCapacity: 2, name: "Not in repository"})],
            opens: new TimeOfDay(8),
            lastSeating: new TimeOfDay(20, 30),
            seatingDuration: dayjs.duration({minutes: 100})
        };

        const result = await new TableController(repository, configuration).getTables();

        expect(result).toEqual([stored]);
    });

    test("can be constructed with the default configuration", async () => {
        const controller = new TableController(new InMemoryTableRepository());

        await expect(controller.getTables()).resolves.toEqual([]);
    });

    test("propagates repository read errors", async () => {
        const repository = new InMemoryTableRepository();
        const failure = new Error("Database unavailable");
        jest.spyOn(repository, "getAll").mockRejectedValue(failure);

        await expect(new TableController(repository).getTables()).rejects.toBe(failure);
    });
});
