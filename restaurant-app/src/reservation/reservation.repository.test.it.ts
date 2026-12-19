import {DatabaseReservationRepository} from "./reservation.repository";
import {createPrismaClient} from "../prisma/client";
import {BadRequest} from "../error/errorHandling";
import {ReservationDTO} from "./reservation";
import {seedTestUser, someUserId} from "../auth/auth.test.fixture";


const prisma = createPrismaClient();
const repository = new DatabaseReservationRepository(prisma);

async function createTable(_name: string) {
    return prisma.table.create({data: {}});
}

describe("DatabaseReservationRepository integration", () => {
    beforeEach(async () => {
        await prisma.reservationTaskTable.deleteMany();
        await prisma.reservationTask.deleteMany();
        await prisma.reservationTable.deleteMany();
        await prisma.reservation.deleteMany();
        await prisma.tableHistory.deleteMany();
        await prisma.table.deleteMany();
        await seedTestUser(someUserId);
    });

    afterAll(async () => {
        await repository.disconnect();
    });

    test("creates reservation with table links and reads it back", async () => {
        const table = await createTable("R1");
        const at = new Date("2030-01-15T12:00:00.000Z");

        const created = await repository.create(new ReservationDTO(
            at.toISOString(),
            someUserId,
            2,
            [{tableId: table.id}]
        ));

        const rows = await repository.read(new Date("2030-01-15T00:00:00.000Z"), new Date("2030-01-15T23:59:59.999Z"));

        expect(created.id).toEqual(expect.any(String));
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            id: created.id,
            userId: someUserId,
            quantity: 2,
            tables: [{tableId: table.id}]
        });
    });

    test("reservation table no longer stores guest names or email addresses", async () => {
        const columns = await prisma.$queryRaw<{column_name: string}[]>`
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'Reservation'
              AND column_name IN ('name', 'email')
        `;

        expect(columns).toEqual([]);
    });

    test("reads all reservations for a local day when only one date is supplied", async () => {
        const table = await createTable("R2");

        await repository.create(new ReservationDTO("2030-02-01T10:00:00.000Z", someUserId, 2, [{tableId: table.id}]));
        await repository.create(new ReservationDTO("2030-02-01T18:00:00.000Z", someUserId, 3, [{tableId: table.id}]));
        await repository.create(new ReservationDTO("2030-02-02T10:00:00.000Z", someUserId, 2, [{tableId: table.id}]));

        const result = await repository.read(new Date("2030-02-01T12:00:00.000Z"));

        expect(result).toHaveLength(2);
        expect(result.map(item => item.userId)).toEqual([someUserId, someUserId]);
    });

    test("reserveAtomically provides only matching reservations and returns false when decide rejects", async () => {
        const tableA = await createTable("A");
        const tableB = await createTable("B");
        const at = new Date("2030-03-10T19:00:00.000Z");

        await repository.create(new ReservationDTO(at.toISOString(), someUserId, 2, [{tableId: tableA.id}]));
        await repository.create(new ReservationDTO(new Date("2030-03-10T20:00:00.000Z").toISOString(), someUserId, 2, [{tableId: tableA.id}]));
        await repository.create(new ReservationDTO(at.toISOString(), someUserId, 2, [{tableId: tableB.id}]));

        let seenExisting = 0;
        const reserved = await repository.reserveAtomically([{tableId: tableA.id}], at, at, existing => {
            seenExisting = existing.length;
            return null;
        });

        expect(reserved).toBe(false);
        expect(seenExisting).toBe(1);

        const rows = await prisma.reservation.findMany();
        expect(rows).toHaveLength(3);
    });

    test("reserveAtomically creates reservation when decide accepts", async () => {
        const table = await createTable("C");
        const at = new Date("2030-03-11T19:00:00.000Z");

        const reserved = await repository.reserveAtomically([{tableId: table.id}], at, at, () => {
            return {
                at,
                userId: someUserId,
                quantity: 4,
                tables: [{tableId: table.id}]
            };
        });

        expect(reserved).toBe(true);

        const rows = await repository.read(new Date("2030-03-11T00:00:00.000Z"), new Date("2030-03-11T23:59:59.999Z"));
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            userId: someUserId,
            quantity: 4,
            tables: [{tableId: table.id}]
        });
    });

    test("rejects reversed read range", async () => {
        const result = repository.read(new Date("2030-03-12T12:00:00.000Z"), new Date("2030-03-11T12:00:00.000Z"));

        await expect(result).rejects.toBeInstanceOf(BadRequest);
        await expect(result).rejects.toThrow("Start date is after end date.");
    });

    test("deletes a reservation by id", async () => {
        const table = await createTable("D");
        const created = await repository.create(new ReservationDTO(
            "2030-03-15T10:00:00.000Z",
            someUserId,
            2,
            [{tableId: table.id}]
        ));

        const deleted = await repository.delete(created.id);

        expect(deleted).toBeTruthy();
        expect(deleted?.id).toBe(created.id);
        await expect(repository.read(new Date("2030-03-15T00:00:00.000Z"), new Date("2030-03-15T23:59:59.999Z"))).resolves.toHaveLength(0);
    });

    test("a new reservation is pending and changes its status only from the expected one", async () => {
        const table = await createTable("S1");
        const created = await repository.create(new ReservationDTO("2030-04-01T12:00:00.000Z", someUserId, 2, [{tableId: table.id}]));

        await expect(repository.findById(created.id)).resolves.toMatchObject({status: "PENDING", tables: [{tableId: table.id}]});
        await expect(repository.changeStatus(created.id, "PENDING", "CONFIRMED")).resolves.toBe(true);
        await expect(repository.changeStatus(created.id, "PENDING", "CANCELLED")).resolves.toBe(false);
        await expect(repository.findById(created.id)).resolves.toMatchObject({status: "CONFIRMED"});
    });

    test("reads and reserves only against reservations that occupy a table", async () => {
        const table = await createTable("S2");
        const at = new Date("2030-04-02T12:00:00.000Z");
        const cancelled = await repository.create(new ReservationDTO(at.toISOString(), someUserId, 2, [{tableId: table.id}]));
        const kept = await repository.create(new ReservationDTO(at.toISOString(), someUserId, 2, [{tableId: table.id}]));
        await repository.changeStatus(cancelled.id, "PENDING", "CANCELLED");

        await expect(repository.read(at)).resolves.toEqual([expect.objectContaining({id: kept.id})]);

        let seen: (string | undefined)[] = [];
        await repository.reserveAtomically([{tableId: table.id}], at, at, existing => {
            seen = existing.map(reservation => reservation.id);
            return null;
        });
        expect(seen).toEqual([kept.id]);
    });
});
