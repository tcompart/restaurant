import Table, {TableDto} from "./table";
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
        return new TableDto({minCapacity: 1, maxCapacity: seats, name: "Standard", communityTable: isCommunity, shape: "unspecified", isActive: true, setupStatus: "UNKNOWN", id: "1"});
    }

    test("creates a table with its configured seat count", () => {
       expect(createTable(9).maxCapacity).toBe(9);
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

    });
});