import Table, {TableDto, TableEntity} from "./table";
import {Seating} from "../reservation/seating";
import {ReservationDTO} from "../reservation/reservation.dto";
import {Reservation} from "../reservation/reservation";
import dayjs from "dayjs";

const duration = require('dayjs/plugin/duration')
dayjs.extend(duration)
describe("table", () => {

    const defaultReservation: Reservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 5);
    const defaultSeating: Seating = new Seating(defaultReservation, dayjs.duration({minutes: 90}));

    const createTable = (seats: number, isCommunity: boolean = false): Table => {
        return new TableDto(1, seats, "Standard", isCommunity, "unspecified", true, "UNKNOWN");
    }

    test("creates a table with its configured seat count", () => {
       expect(createTable(9).maxCapacity).toBe(9);
    });

    test("reserve a table with a non fitting number of seats throws an error", () => {
        const table = createTable(4);
        expect(() => table.reserve(defaultSeating)).toThrow("Table cannot fit the seating.");
    })

    test("enforces minimum capacity and preserves table properties when reserved", () => {
        const table = new TableDto(3, 8, "Rund", true, "round", true, "UNKNOWN");
        const small = new Seating({at: new Date(), quantity: 2}, dayjs.duration({minutes: 90}));
        const valid = new Seating({at: new Date(), quantity: 3}, dayjs.duration({minutes: 90}));

        expect(table.fits(small)).toBe(false);
        const remaining = table.reserve(valid);
        expect(remaining.maxCapacity).toBe(5);
        expect(remaining.minCapacity).toBe(3);
        expect(remaining.name).toBe("Rund");
        expect(remaining.shape).toBe("round");
        expect(remaining.fits(small)).toBe(false);
    });

    test.each([false, true])("entity reservation preserves the original and allocates seats (community: %s)", isCommunity => {
        const table = new TableEntity(1, 8, "Rund", isCommunity, "round", true, "UNKNOWN");
        const seating = new Seating({at: new Date(), quantity: 3}, dayjs.duration({minutes: 90}));
        const remaining = table.reserve(seating);

        expect(table.maxCapacity).toBe(8);
        expect(remaining.maxCapacity).toBe(isCommunity ? 5 : 0);
        expect(remaining.name).toBe(table.name);
        expect(remaining.setupStatus).toBe(table.setupStatus);
    });

    describe('with community seating', () => {
        test('5 people can sit at it', () => {
            expect(createTable(5, true).fits(defaultSeating)).toBe(true);
        });

        test('5 people cannot sit at table with 4 seats.', () => {
            expect(createTable(4, true).fits(defaultSeating)).toBe(false);
        });

        test('2 people can sit at table with 4 seats.', () => {
            const reservation: Reservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 2);
            const seating: Seating = new Seating(reservation, dayjs.duration({minutes: 90}));
            expect(createTable(4, true).fits(seating)).toBe(true);
        });

        test('5 people cannot sit at table with 3 seats.', () => {
            expect(createTable(3, true).fits(defaultSeating)).toBe(false);
        });

        test('with community 2 people can sit at table with 4 seats and 1 existing reservation for 2 people.', () => {
            const reservation: Reservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 2);
            const seating: Seating = new Seating(reservation, dayjs.duration({minutes: 90}));
            const table = createTable(4, true);
            expect(table.fits(seating)).toBe(true);
            expect(table.isCommunityTable).toBe(true);
            const reservedTable = table.reserve(seating);
            expect(reservedTable.fits(seating)).toBe(true);
            expect(reservedTable.isCommunityTable).toBe(true);
            const secondTable = reservedTable.reserve(seating);
            expect(secondTable.fits(seating)).toBe(false);
            expect(secondTable.isCommunityTable).toBe(true);
            expect(secondTable.maxCapacity).toBe(0);
        });

    });

    describe('with standard seating', () => {
        test('5 people can sit at it', () => {
            expect(createTable(5).fits(defaultSeating)).toBe(true);
        });

        test('still rejects 5 people at a 4-seat table.', () => {
            expect(createTable(4).fits(defaultSeating)).toBe(false);
        });

        test('2 people can sit at table with 4 seats.', () => {
            const reservation: Reservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 2);
            const seating: Seating = new Seating(reservation, dayjs.duration({minutes: 90}));
            expect(createTable(4).fits(seating)).toBe(true);
        });

        test('5 people cannot sit at table with 4 seats.', () => {
            expect(createTable(4).fits(defaultSeating)).toBe(false);
        });

        test('2 people can only sit at table with 4 seats without anyone else.', () => {
            const reservation: Reservation = new ReservationDTO(new Date().toISOString().split('T')[0], "me@myself.org", "Dieter", 2);
            const seating: Seating = new Seating(reservation, dayjs.duration({minutes: 90}));
            const table = createTable(4, false);
            expect(table.fits(seating)).toBe(true);
            expect(table.isCommunityTable).toBe(false);
            const reservedTable = table.reserve(seating);
            expect(reservedTable.fits(seating)).toBe(false);
            expect(reservedTable.isCommunityTable).toBe(false);
            expect(reservedTable.maxCapacity).toBe(0);
        })
    });
});