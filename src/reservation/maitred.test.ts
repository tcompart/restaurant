import MaitreDeSalle from "./maitreDeSalle";
import dayjs from "dayjs";
import {TableDto} from "../table/table";
import {TimeOfDay} from "../time/timeOfDay";
import {BadRequest, TooManyReservationError} from "../error/errorHandling";
import {Seating} from "./seating";
import {ReservationDTO} from "./reservation";

const duration = require('dayjs/plugin/duration')
dayjs.extend(duration)

describe('Maître de Salle', () => {

    const lunch = new Date();
    lunch.setHours(12);
    const candidate = new ReservationDTO(lunch.toISOString(), "candidate@email.com", 'I am the candidate', 4);

    const twelveThirty = new Date();
    twelveThirty.setHours(12, 30);

    const one = new Date();
    one.setHours(13, 0);

    const createTable = (numberOfSeats: number, isCommunityTable: boolean = false) => {
        return new TableDto({minCapacity: 1, maxCapacity: numberOfSeats, name: "Standard", communityTable: isCommunityTable, shape: "unspecified", isActive: true, setupStatus: "UNKNOWN"});
    }

    describe('willAccept', () => {
        test('does not accept without tables', () => {
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), []);

            const date = new Date();
            date.setHours(10, 30);
            expect(() => maitreDeSalle.willAccept(date, [], candidate)).toThrow(BadRequest)
        });

        test('does not accept outside of hours', () => {
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), [createTable(10)]);

            const date = new Date();
            date.setHours(7, 30);
            expect(maitreDeSalle.willAccept(date, [], candidate)).toBe(false);
        });

        test('does not accept outside of hours later', () => {
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), [createTable(10)]);

            const date = new Date();
            date.setHours(21);
            expect(maitreDeSalle.willAccept(date, [], candidate)).toBe(false);
        });

        test('does not accept if no tables available', () => {
            const validReservation = new ReservationDTO(twelveThirty.toISOString(), "my@email.com", 'My Name', 7);
            const tables = [createTable(6)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

            expect(maitreDeSalle.willAccept(twelveThirty, [candidate], validReservation)).toBeFalsy();
        });

        test('does accept valid reservation on empty table at correct time without existing reservations', () => {
            const validReservation = new ReservationDTO(twelveThirty.toISOString(), "my@email.com", 'My Name', 4);
            const tables = [createTable(8)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

            expect(maitreDeSalle.willAccept(twelveThirty, [], validReservation)).toBe(true);
        });

        test('does accept valid reservation on empty table at correct time', () => {
            const validReservation = new ReservationDTO(one.toISOString(), "my@email.com", 'My Name', 4);
            const tables = [createTable(8)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

            expect(maitreDeSalle.willAccept(one, [], validReservation)).toBeTruthy();
        });

        test('can accept multiple valid reservations if table is free at specific time', () => {
            const fourPM = new Date();
            fourPM.setHours(16, 0);

            const reservation1 = new ReservationDTO(twelveThirty.toISOString(), "me@email.com", 'Me', 7);
            const reservation2 = new ReservationDTO(fourPM.toISOString(), "my@email.com", 'Myself', 2);
            const tables = [createTable(8)];

            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

            expect(maitreDeSalle.willAccept(twelveThirty, [reservation1], reservation2)).toBeTruthy();
        })

        test('cannot accept valid reservation if fully booked tables at correct time', () => {
            const reservation1 = new ReservationDTO(twelveThirty.toISOString(), "me@email.com", 'Me', 7);
            const reservation2 = new ReservationDTO(one.toISOString(), "my@email.com", 'Myself', 2);
            const reservation3 = new ReservationDTO(one.toISOString(), "i@email.com", 'And I', 4);
            const tables = [createTable(8), createTable(4)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

            expect(maitreDeSalle.willAccept(twelveThirty, [reservation1, reservation2], reservation3)).toBeFalsy()
        });

        test('one reservation can be accepted multiple times if it fits on the same table', () => {
            const singleReservation = new ReservationDTO(twelveThirty.toISOString(), "me@email.com", 'Me', 7);

            const tables = [createTable(8), createTable(6)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

            expect(maitreDeSalle.willAccept(twelveThirty, [singleReservation], candidate)).toBe(true);
            expect(maitreDeSalle.willAccept(twelveThirty, [singleReservation], candidate)).toBe(true);
            expect(maitreDeSalle.willAccept(twelveThirty, [singleReservation], candidate)).toBe(true);
            expect(maitreDeSalle.willAccept(twelveThirty, [singleReservation], candidate)).toBe(true);
        });

        test('throws TooManyReservationError if tables are overbooked', () => {
            const reservation1 = new ReservationDTO(twelveThirty.toISOString(), "me@email.com", 'Me', 7);
            const reservation2 = new ReservationDTO(one.toISOString(), "my@email.com", 'Myself', 2);

            const tables = [createTable(8)];

            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            expect(() => maitreDeSalle.willAccept(twelveThirty, [reservation1, reservation2], candidate)).toThrow(TooManyReservationError);
        });

        // currently not implemented, but should be possible in the future
        test('can accept reservations on community tables if space exists', () => {
            const reservation1 = new ReservationDTO(twelveThirty.toISOString(), "me@email.com", 'Me', 4);
            const reservation2 = new ReservationDTO(one.toISOString(), "my@email.com", 'Myself', 2);

            const tables = [createTable(8, true)];

            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            expect(maitreDeSalle.willAccept(twelveThirty, [reservation1], reservation2)).toBeTruthy();
        });
    });

    describe('isAvailable', () => {
        test('returns true if a table is available for a given date and quantity', async () => {
          const tables = [createTable(8)];
          const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
          const date = new Date();
          date.setDate(date.getDate() + 1);
          date.setHours(12, 0, 0, 0);

          expect(maitreDeSalle.isAvailable(date, [], 4)).toBe(true);
        });

        test('returns false if no table is available for a given date and quantity', async () => {
           const reservation1 = new ReservationDTO(twelveThirty.toISOString(), "me@email.com", 'Me', 8);

            const tables = [createTable(8)];
           const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

           expect(maitreDeSalle.isAvailable(one, [reservation1], 4)).toBe(false);
        });

        test('returns false if only smaller tables are available for a given date and quantity', async () => {
           const tables = [createTable(2), createTable(2)];
           const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
           const date = new Date();
           date.setDate(date.getDate() + 1);
           date.setHours(12, 0, 0, 0);

           expect(maitreDeSalle.isAvailable(date, [], 5)).toBe(false);
        });

        test('returns true if two smaller tables can accommodate a larger party', async () => {
            const tables = [createTable(2), createTable(2)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            const date = new Date();
            date.setDate(date.getDate() + 1);
            date.setHours(12, 0, 0, 0);

            expect(maitreDeSalle.isAvailable(date, [], 4)).toBe(true);
        });

        test('returns false for overlapping reservation on the same standard table even if capacity remains', async () => {
            const standardTable = createTable(10, false);
            const tables = [standardTable];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            const existingReservation = new ReservationDTO(one.toISOString(), "taken@table.com", "Taken", 5, [{tableId: standardTable.id}]);

            expect(maitreDeSalle.isAvailable(one, [existingReservation], 2)).toBe(false);
        });

        test('returns true only up to the exact remaining capacity on community tables', async () => {
            const communityTable = createTable(10, true);
            const tables = [communityTable];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            const existingReservation = new ReservationDTO(one.toISOString(), "community@table.com", "Community", 6, [{tableId: communityTable.id}]);

            expect(maitreDeSalle.isAvailable(one, [existingReservation], 4)).toBe(true);
            expect(maitreDeSalle.isAvailable(one, [existingReservation], 5)).toBe(false);
        });

        test('does not mix community and standard tables in a single combination', async () => {
            const tables = [createTable(3, true), createTable(2, false)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            const date = new Date();
            date.setDate(date.getDate() + 1);
            date.setHours(12, 0, 0, 0);

            expect(maitreDeSalle.isAvailable(date, [], 5)).toBe(false);
        });
    });

    describe('findAvailableTables', () => {
        test('prefers a single fitting table over a combination', () => {
            const smallA = createTable(2, false);
            const smallB = createTable(2, false);
            const large = createTable(4, false);
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), [smallA, smallB, large]);

            const selected = maitreDeSalle.findAvailableTables(one, 4, []);

            expect(selected).toHaveLength(1);
            expect(selected[0].id).toBe(large.id);
        });
    });

    describe('isAvailableWithFromTO', () => {
        test('starts on the requested date at the end of a long month', () => {
            jest.useFakeTimers().setSystemTime(new Date(2025, 1, 1, 12, 0));
            try {
                const maitreDeSalle = new MaitreDeSalle(
                    new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), [createTable(8)]
                );
                const from = new Date(2025, 0, 31, 12, 0);
                const to = new Date(2025, 0, 31, 13, 0);

                expect(maitreDeSalle.getAvailableDates(from, to, [], 4))
                    .toEqual([from, new Date(2025, 0, 31, 12, 30)]);
            } finally {
                jest.useRealTimers();
            }
        });

        test('return multiple available dates for a given date range and quantity', async () => {
            const tables = [createTable(8)];
            const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);
            const from = new Date();
            from.setMonth(0);
            from.setDate(1);
            from.setFullYear(2025);

            const to = new Date();
            to.setMonth(1);
            to.setDate(1);
            to.setFullYear(2025);

            const availableDates = await maitreDeSalle.getAvailableDates(from, to, [], 4);
            expect(availableDates).toContainEqual(new Date(2025,0,2, 9, 30, 0, 0));
            expect(availableDates).toContainEqual(new Date(2025,0,2, 10, 0, 0, 0));
            expect(availableDates).toContainEqual(new Date(2025,0,2, 10, 30, 0, 0));
        });
    });

    describe('allocate with community table', () => {

        const tables = [createTable(4, true)];
        const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

        test('returns a fitting community table for an overlapping reservation', () => {
            const existingReservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 2);
            const newSeating = new Seating(existingReservation, dayjs.duration({minutes: 90}));

            const allocated = maitreDeSalle.allocate([existingReservation], tables);
            const allocatedTable = allocated.pop();

            if (!allocatedTable) throw new Error("No table allocated");
            expect(allocatedTable.isCommunityTable).toBe(true);
            expect(allocatedTable.fits(newSeating)).toBe(true);
        });
    });

    describe('allocate with standard table', () => {

        const tables = [createTable(4, false)];
        const maitreDeSalle = new MaitreDeSalle(new TimeOfDay(8), new TimeOfDay(20, 30), dayjs.duration({minutes: 100}), tables);

        test('consumes the only standard table when seating an overlapping reservation', () => {
            const existingReservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 2);

            const allocated = maitreDeSalle.allocate([existingReservation], tables);

            expect(allocated).toHaveLength(0);
        });

        test('throws TooManyReservationError when no table can fit an existing reservation', () => {
            const oversizedReservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 10);
            expect(() => maitreDeSalle.allocate([oversizedReservation], tables)).toThrow(TooManyReservationError);
        });
    });
});