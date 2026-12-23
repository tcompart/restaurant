import {someUserId} from "../auth/auth.test.fixture";
import {BadRequest} from "../error/errorHandling";
import {DatabaseReservationRepository, InMemoryReservationRepository} from "./reservation.repository";
import {ReservationImpl} from "./reservation";


describe('ReservationRepository', () => {

    const findMany = jest.fn();
    const findUnique = jest.fn();
    const updateMany = jest.fn();
    const prismaStub = {
        reservation: {
            findMany: (...args: unknown[]) => findMany(...args),
            findUnique: (...args: unknown[]) => findUnique(...args),
            updateMany: (...args: unknown[]) => updateMany(...args)
        },
        $disconnect: jest.fn(),
    } as any;
    const occupying = {in: ["PENDING", "CONFIRMED", "SEATED"]};


    describe('in memory', () => {
        test('scopes reads by user without changing unfiltered occupancy reads', async () => {
            const database = new InMemoryReservationRepository();
            const at = new Date(2030, 0, 15, 12, 0);
            const own = await database.create(new ReservationImpl(at, 'user-a', 2));
            const other = await database.create(new ReservationImpl(at, 'user-b', 2));

            const scope = {kind: "own" as const, userId: 'user-a'};
            expect(Array.from(await database.read(at, at, scope))).toEqual([
                expect.objectContaining({id: own.id})
            ]);
            await expect(database.findById(other.id, scope)).resolves.toBeNull();
            await expect(database.findById(own.id, scope)).resolves.toMatchObject({id: own.id});
            await expect(database.read(at, at, {kind: "all"})).resolves.toHaveLength(2);
            await expect(database.read(at, at)).resolves.toHaveLength(2);
        });

        test('includes both exact range bounds across days and excludes outside reservations', async () => {
            const database = new InMemoryReservationRepository();
            const from = new Date(2025, 2, 30, 12, 0);
            const to = new Date(2025, 3, 1, 12, 0);
            for (const [at] of [
                [new Date(from.getTime() - 60_000), 'before'],
                [from, 'start'],
                [new Date(2025, 2, 31, 12, 0), 'middle'],
                [to, 'end'],
                [new Date(to.getTime() + 60_000), 'after']
            ] as [Date, string][]) {
                await database.create(new ReservationImpl(at, someUserId, 1));
            }

            const result = await database.read(from, to);
            expect(Array.from(result, reservation => reservation.userId)).toEqual([someUserId, someUserId, someUserId]);
            expect(Array.from(await database.read(from, from), reservation => reservation.userId)).toEqual([someUserId]);
        });

        test('rejects reversed bounds', async () => {
            const database = new InMemoryReservationRepository();
            const result = database.read(new Date(2025, 2, 31), new Date(2025, 2, 30));
            await expect(result).rejects.toBeInstanceOf(BadRequest);
            await expect(result).rejects.toThrow("Start date is after end date.");
        });

        describe('status', () => {
            const at = new Date(2030, 0, 15, 12, 0);

            test('a created reservation is pending', async () => {
                const database = new InMemoryReservationRepository();

                const created = await database.create(new ReservationImpl(at, someUserId, 2));

                await expect(database.findById(created.id)).resolves.toMatchObject({status: 'PENDING'});
            });

            test('an atomically reserved reservation is pending', async () => {
                const database = new InMemoryReservationRepository();

                await database.reserveAtomically([{tableId: 't1'}], at, at, () => (
                    {id: 'r1', at: at.toISOString(), userId: someUserId, quantity: 2}
                ));

                await expect(database.findById('r1')).resolves.toMatchObject({status: 'PENDING', tables: [{tableId: 't1'}]});
            });

            test('finds nothing for an unknown id', async () => {
                await expect(new InMemoryReservationRepository().findById('unknown')).resolves.toBeNull();
            });

            test('changes the status only while it is still the expected one', async () => {
                const database = new InMemoryReservationRepository();
                const created = await database.create(new ReservationImpl(at, someUserId, 2));

                await expect(database.changeStatus(created.id, 'CONFIRMED', 'SEATED')).resolves.toBe(false);
                await expect(database.changeStatus(created.id, 'PENDING', 'CONFIRMED')).resolves.toBe(true);
                await expect(database.findById(created.id)).resolves.toMatchObject({status: 'CONFIRMED'});
            });

            test('reads only reservations that occupy a table', async () => {
                const database = new InMemoryReservationRepository();
                await database.create(new ReservationImpl(at, someUserId, 2));
                const cancelled = await database.create(new ReservationImpl(at, someUserId, 2));
                await database.changeStatus(cancelled.id, 'PENDING', 'CANCELLED');

                expect(Array.from(await database.read(at), reservation => reservation.userId)).toEqual([someUserId]);
                expect(Array.from(await database.read(at, at), reservation => reservation.userId)).toEqual([someUserId]);
            });

            test('an atomic reservation sees every reservation of its tables within the given window', async () => {
                const database = new InMemoryReservationRepository();
                const overlapping = new Date(2030, 0, 15, 12, 30);
                await database.reserveAtomically([{tableId: 't1'}], overlapping, overlapping, () => (
                    {id: 'r1', at: overlapping.toISOString(), userId: someUserId, quantity: 2}
                ));
                const decide = jest.fn().mockReturnValue(null);

                await database.reserveAtomically([{tableId: 't1'}], new Date(2030, 0, 15, 10, 20), new Date(2030, 0, 15, 13, 40), decide);

                expect(Array.from(decide.mock.calls[0][0], (reservation: {at: string}) => reservation.at)).toEqual([overlapping.toISOString()]);
            });

            test('an atomic reservation ignores reservations that no longer occupy the table', async () => {
                const database = new InMemoryReservationRepository();
                const reservation = {id: 'r1', at: at.toISOString(), userId: someUserId, quantity: 2};
                await database.reserveAtomically([{tableId: 't1'}], at, at, () => reservation);
                await database.changeStatus('r1', 'PENDING', 'CANCELLED');
                const decide = jest.fn().mockReturnValue({...reservation, id: 'r2'});

                await expect(database.reserveAtomically([{tableId: 't1'}], at, at, decide)).resolves.toBe(true);
                expect(Array.from(decide.mock.calls[0][0])).toEqual([]);
            });
        });
    });

    describe('in db', () => {
        beforeEach(() => {
            findMany.mockReset().mockResolvedValue([]);
            findUnique.mockReset().mockResolvedValue(null);
            updateMany.mockReset();
        });

        test('adds the user restriction to both list and individual queries', async () => {
            const repository = new DatabaseReservationRepository(prismaStub);
            const at = new Date(2030, 0, 15, 12, 0);
            const scope = {kind: "own" as const, userId: 'user-a'};
            await repository.read(at, at, scope);
            await repository.findById('reservation-b', scope);

            expect(findMany).toHaveBeenCalledWith({
                where: {at: {gte: at, lte: at}, status: occupying, userId: 'user-a'},
                include: {tables: true}
            });
            expect(findUnique).toHaveBeenCalledWith({
                where: {id: 'reservation-b', userId: 'user-a'},
                include: {tables: true}
            });
        });

        test('changes the status only while it is still the expected one', async () => {
            updateMany.mockResolvedValueOnce({count: 1}).mockResolvedValueOnce({count: 0});
            const repository = new DatabaseReservationRepository(prismaStub);

            await expect(repository.changeStatus('r1', 'PENDING', 'CONFIRMED')).resolves.toBe(true);
            await expect(repository.changeStatus('r1', 'PENDING', 'CANCELLED')).resolves.toBe(false);
            expect(updateMany).toHaveBeenCalledWith({where: {id: 'r1', status: 'PENDING'}, data: {status: 'CONFIRMED'}});
        });

        test('finds a reservation with its status and tables by id', async () => {
            const at = new Date(2030, 0, 15, 12, 0);
            findUnique.mockResolvedValue({
                id: 'r1', at, createdAt: at, userId: someUserId, quantity: 2,
                status: 'SEATED', tables: [{tableId: 't1'}]
            });

            await expect(new DatabaseReservationRepository(prismaStub).findById('r1')).resolves.toMatchObject({
                id: 'r1', status: 'SEATED', tables: [{tableId: 't1'}]
            });
            expect(findUnique).toHaveBeenCalledWith({where: {id: 'r1'}, include: {tables: true}});
        });

        test('finds nothing for an unknown id', async () => {
            await expect(new DatabaseReservationRepository(prismaStub).findById('unknown')).resolves.toBeNull();
        });

        test('queries exact inclusive bounds across days', async () => {
            const from = new Date(2025, 2, 30, 11, 0);
            const to = new Date(2025, 3, 1, 13, 30);
            const rows = [{
                id: "res-1",
                at: from,
                createdAt: new Date(2025, 2, 29, 10, 0),
                userId: someUserId,
                quantity: 4,
                tables: [{tableId: "4324898"}],
            }];
            findMany.mockResolvedValue(rows);

            await expect(new DatabaseReservationRepository(prismaStub).read(from, to)).resolves.toEqual([
                {
                    id: "res-1",
                    at: from,
                    createdAt: new Date(2025, 2, 29, 10, 0),
                    userId: someUserId,
                    quantity: 4,
                    tables: [{tableId: "4324898"}],
                }
            ]);
            expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: from, lte: to}, status: occupying}});
        });

        test('queries the entire local day when only one date is supplied', async () => {
            const at = new Date(2025, 2, 30, 12, 0);
            const start = new Date(2025, 2, 30, 0, 0, 0, 0);
            const end = new Date(2025, 2, 30, 23, 59, 59, 999);

            await new DatabaseReservationRepository(prismaStub).read(at);

            expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: start, lte: end}, status: occupying}});
        });

        test('uses an exact instant when both bounds are equal', async () => {
            const at = new Date(2025, 2, 30, 12, 0);

            await new DatabaseReservationRepository(prismaStub).read(at, at);

            expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: at, lte: at}, status: occupying}});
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
                expect(findMany).toHaveBeenCalledWith({include: { tables: true }, where: {at: {gte: start, lte: end}, status: occupying}});
            } finally {
                jest.useRealTimers();
            }
        });
    })
});
