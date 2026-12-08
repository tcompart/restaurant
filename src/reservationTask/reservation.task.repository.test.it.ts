import {DatabaseReservationTaskRepository} from "./reservation.task.repository";
import {createPrismaClient} from "../prisma/client";
import {TableSetupStatus} from "@prisma/client";

const prisma = createPrismaClient();
const repository = new DatabaseReservationTaskRepository(prisma);

async function seedReservationWithTable(overrides?: { setupStatus?: TableSetupStatus }) {
    const table = await prisma.table.create({
        data: {
            name: "Task table",
            shape: "square",
            minCapacity: 1,
            maxCapacity: 4,
            communityTable: false,
            isActive: true,
            setupStatus: overrides?.setupStatus ?? "SET_UP"
        }
    });

    const reservation = await prisma.reservation.create({
        data: {
            at: new Date("2030-01-15T12:00:00.000Z"),
            name: "Guest",
            email: "guest@example.com",
            quantity: 2,
            tables: {create: [{tableId: table.id}]}
        }
    });

    return {table, reservation};
}

describe("DatabaseReservationTaskRepository", () => {
    beforeEach(async () => {
        await prisma.reservationTaskTable.deleteMany();
        await prisma.reservationTask.deleteMany();
        await prisma.reservationTable.deleteMany();
        await prisma.reservation.deleteMany();
        await prisma.table.deleteMany();
    });

    afterAll(async () => {
        await repository.disconnect();
    });

    test("creates task with table links and reads it back via list", async () => {
        const {table, reservation} = await seedReservationWithTable({setupStatus: "STORED"});

        const created = await repository.create({
            reservationId: reservation.id,
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Set up stored table",
            dueAt: new Date("2030-01-15T11:00:00.000Z"),
            note: "Prepare before lunch",
            createdBy: "system"
        });

        expect(created.id).toEqual(expect.any(String));
        expect(created.status).toBe("OPEN");
        expect(created.version).toBe(1);

        const tasks = await repository.list({status: "OPEN"});
        expect(tasks).toHaveLength(1);
        expect(tasks[0]).toMatchObject({
            id: created.id,
            reservationId: reservation.id,
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Set up stored table",
            createdBy: "system"
        });
    });

    test("filters tasks by date range and sorts by dueAt ascending", async () => {
        const {table, reservation} = await seedReservationWithTable();

        await repository.create({
            reservationId: reservation.id,
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Later",
            dueAt: new Date("2030-01-15T13:00:00.000Z"),
            createdBy: "system"
        });

        const second = await repository.create({
            reservationId: reservation.id,
            tableIds: [table.id],
            taskType: "CLARIFY_TABLE_STATUS",
            reason: "In range",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        const result = await repository.list({
            from: new Date("2030-01-15T11:30:00.000Z"),
            to: new Date("2030-01-15T12:30:00.000Z")
        });

        expect(result).toHaveLength(1);
        expect(result[0].id).toBe(second.id);
        expect(result.map(task => task.dueAt.toISOString())).toEqual([
            "2030-01-15T12:00:00.000Z"
        ]);
    });

    test("completes task with expectedVersion and rejects stale completion", async () => {
        const {table, reservation} = await seedReservationWithTable();

        const created = await repository.create({
            reservationId: reservation.id,
            tableIds: [table.id],
            taskType: "PREPARE_TABLE",
            reason: "Prepare",
            dueAt: new Date("2030-01-15T12:00:00.000Z"),
            createdBy: "system"
        });

        const stale = await repository.complete(created.id, created.version + 1);
        expect(stale).toBeNull();

        const completed = await repository.complete(created.id, created.version);
        expect(completed).not.toBeNull();
        expect(completed?.status).toBe("DONE");
        expect(completed?.version).toBe(2);

        const alreadyDone = await repository.complete(created.id, 2);
        expect(alreadyDone).toBeNull();
    });
});


