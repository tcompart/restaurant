import {BadRequest} from "../error/errorHandling";
import {DatabaseReservationRepository, InMemoryReservationRepository} from "./reservation.repository";
import {ReservationImpl} from "./reservation";

describe('ReservationRepository', () => {

    const findMany = jest.fn();
    const prismaStub = {
        reservation: {findMany: (...args: unknown[]) => findMany(...args)},
        $disconnect: jest.fn(),
    } as any;


    describe('in memory', () => {
        test('includes both exact range bounds across days and excludes outside reservations', async () => {
            const database = new InMemoryReservationRepository();
            const from = new Date(2025, 2, 30, 12, 0);
            const to = new Date(2025, 3, 1, 12, 0);
            for (const [at, name] of [
                [new Date(from.getTime() - 60_000), 'before'],
                [from, 'start'],
                [new Date(2025, 2, 31, 12, 0), 'middle'],
                [to, 'end'],
                [new Date(to.getTime() + 60_000), 'after']
            ] as [Date, string][]) {
                await database.create(new ReservationImpl(at, 'guest@example.com', name, 1));
            }

            const result = await database.read(from, to);
            expect(Array.from(result, reservation => reservation.name)).toEqual(['start', 'middle', 'end']);
            expect(Array.from(await database.read(from, from), reservation => reservation.name)).toEqual(['start']);
        });

        test('rejects reversed bounds', async () => {
            const database = new InMemoryReservationRepository();
            const result = database.read(new Date(2025, 2, 31), new Date(2025, 2, 30));
            await expect(result).rejects.toBeInstanceOf(BadRequest);
            await expect(result).rejects.toThrow("Start date is after end date.");
        });
    });

    describe('in db', () => {
        beforeEach(() => {
            findMany.mockReset().mockResolvedValue([]);
        });

        test('queries exact inclusive bounds across days', async () => {
            const from = new Date(2025, 2, 30, 11, 0);
            const to = new Date(2025, 3, 1, 13, 30);
            const rows = [{
                id: "res-1",
                at: from,
                createdAt: new Date(2025, 2, 29, 10, 0),
                email: "guest@example.com",
                name: "Guest",
                quantity: 4,
                tables: [{tableId: "4324898"}],
            }];
            findMany.mockResolvedValue(rows);

            await expect(new DatabaseReservationRepository(prismaStub).read(from, to)).resolves.toEqual([
                {
                    id: "res-1",
                    at: from,
                    createdAt: new Date(2025, 2, 29, 10, 0),
                    email: "guest@example.com",
                    name: "Guest",
                    quantity: 4,
                    tables: [{tableId: "4324898"}],
                }
            ]);
            expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: from, lte: to}}});
        });

        test('queries the entire local day when only one date is supplied', async () => {
            const at = new Date(2025, 2, 30, 12, 0);
            const start = new Date(2025, 2, 30, 0, 0, 0, 0);
            const end = new Date(2025, 2, 30, 23, 59, 59, 999);

            await new DatabaseReservationRepository(prismaStub).read(at);

            expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: start, lte: end}}});
        });

        test('uses an exact instant when both bounds are equal', async () => {
            const at = new Date(2025, 2, 30, 12, 0);

            await new DatabaseReservationRepository(prismaStub).read(at, at);

            expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: at, lte: at}}});
        });

        test('rejects reversed bounds without querying', async () => {
            const from = new Date(2025, 2, 31, 12, 0);
            const to = new Date(2025, 2, 30, 12, 0);

            const result = new DatabaseReservationRepository(prismaStub).read(from, to);
            await expect(result).rejects.toBeInstanceOf(BadRequest);
            await expect(result).rejects.toThrow("Start date is after end date.");
            expect(findMany).not.toHaveBeenCalled();
        });

        test('queries the entire local day for a future date', async () => {
            jest.useFakeTimers().setSystemTime(new Date(2025, 2, 30, 12, 0));
            try {
                const at = new Date(2025, 2, 31, 21, 0);
                const start = new Date(2025, 2, 31, 0, 0, 0, 0);
                const end = new Date(2025, 2, 31, 23, 59, 59, 999);

                await expect(new DatabaseReservationRepository(prismaStub).read(at)).resolves.toEqual([]);
                expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: start, lte: end}}});
            } finally {
                jest.useRealTimers();
            }
        });
    })
});
