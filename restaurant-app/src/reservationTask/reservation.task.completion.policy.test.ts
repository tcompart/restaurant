import {someUserId} from "../auth/auth.test.fixture";
import {Reservation} from "../reservation/reservation";
import {TableDto, TableSetupStatus} from "../table/table";
import {ReservationTaskCompletionPolicy} from "./reservation.task.completion.policy";
import {newReservationTaskEntity, ReservationTaskType} from "./reservationTask";

describe("ReservationTaskCompletionPolicy", () => {
    const policy = new ReservationTaskCompletionPolicy();
    const taskFor = (taskType: ReservationTaskType) => newReservationTaskEntity({
        reservationId: "own-reservation",
        tableIds: ["table-a", "table-b"],
        taskType,
        reason: "Prepare for service",
        dueAt: new Date("2030-01-15T12:00:00.000Z"),
        createdBy: "system"
    });
    const table = (setupStatus: TableSetupStatus) => new TableDto({setupStatus});
    const reservation = (id: string, tableIds: string[]): Reservation => ({
        id,
        at: "2030-01-15T12:00:00.000Z",
        userId: someUserId,
        quantity: 2,
        tables: tableIds.map(tableId => ({tableId}))
    });

    const blockersFor = (
        taskType: ReservationTaskType,
        tables: (TableDto | null)[],
        reservations: Reservation[] = []
    ) => policy.getBlockedHints(taskFor(taskType), tables, reservations);


    test("allows clarification when no table status is UNKNOWN", () => {
        expect(blockersFor("CLARIFY_TABLE_STATUS", [table("SET_UP"), table("STORED")])).toEqual([]);
    });

    test("blocks clarification when a table status is UNKNOWN", () => {
        expect(blockersFor("CLARIFY_TABLE_STATUS", [table("SET_UP"), table("UNKNOWN")]))
            .toEqual([expect.objectContaining({message: "Cannot complete clarification task while table status is UNKNOWN"})]);
    });

    test.each(["PREPARE_TABLE", "PREPARE_COMBINATION"] as const)(
        "allows %s when all tables are SET_UP",
        taskType => {
            expect(blockersFor(taskType, [table("SET_UP"), table("SET_UP")])).toEqual([]);
        }
    );

    test.each([
        ["PREPARE_TABLE", "Cannot complete preparation task while table status is not SET_UP"],
        ["PREPARE_COMBINATION", "Cannot complete combination task while any table is not SET_UP"]
    ] as const)("blocks %s when a table is not SET_UP or missing", (taskType, message) => {
        expect(blockersFor(taskType, [table("SET_UP"), table("STORED")]))
            .toEqual([expect.objectContaining({message})]);
        expect(blockersFor(taskType, [table("SET_UP"), null]))
            .toEqual([expect.objectContaining({message})]);
    });

    test("preserves clarification behavior for a missing table", () => {
        expect(blockersFor("CLARIFY_TABLE_STATUS", [null])).toEqual([]);
    });

    test("blocks a combination when another reservation uses a participating table", () => {
        expect(blockersFor("PREPARE_COMBINATION", [table("SET_UP"), table("SET_UP")], [
            reservation("other-reservation", ["table-b"])
        ])).toEqual([expect.objectContaining({message: "Cannot complete combination task while any table is occupied"})]);
    });

    test("allows a combination with its own reservation and unrelated or unassigned tables", () => {
        expect(blockersFor("PREPARE_COMBINATION", [table("SET_UP"), table("SET_UP")], [
            reservation("own-reservation", ["table-a"]),
            reservation("other-reservation", ["table-c"]),
            {...reservation("unassigned-reservation", []), tables: null}
        ])).toEqual([]);
    });
});
