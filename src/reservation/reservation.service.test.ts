import ReservationService from "./reservation.service";
import {ReservationDTO} from "./reservation.dto";
import {FakeDatabase} from "./fake-database";
import {InMemoryTableRepository} from "../table/table.repository";
import {Configuration} from "./configuration";
import {BadRequest, TooManyReservationError} from "./errorHandling";
import {TableDto} from "../table/table";
import {ReservationImpl} from "./reservation.impl";
import {TimeOfDay} from "./timeOfDay";
import dayjs from "dayjs";
import {InMemoryReservationTaskRepository} from "../table/reservation.task.repository";

const duration = require('dayjs/plugin/duration')
dayjs.extend(duration)

describe('ReservationService', () => {

    const someName = 'This is a name';
    const someEmail = 'me@mail.com';

    describe('validateReservation', () => {

        const reservationDatabase = new FakeDatabase();
        const tableDatabase = new InMemoryTableRepository();
        const taskRepository = new InMemoryReservationTaskRepository();
        const reservationService = new ReservationService(reservationDatabase, tableDatabase, {} as Configuration, taskRepository);


        it.each([
            '99-2343-2343:32894;:343',
            'hallo',
            '',
            '2023-02-31 10:00',
        ])(' requires to fail on invalid date %p', async (invalidDate) => {
            const reservationDTO = new ReservationDTO(invalidDate, someEmail, someName, 5);
            expect(() => reservationService.validateReservation(reservationDTO)).toThrow(invalidDate + " is not a valid date");
        });

        it('not allowed without emails', async () => {
            expect(() => reservationService.validateReservation(new ReservationDTO(new Date('2023-03-11 19:00').toISOString(), '', someName, 5))).toThrow("email needs to be defined.");
        });
    });


    describe('reserve', () => {
        const reservationDatabase = new FakeDatabase();
        const tableDatabase = new InMemoryTableRepository();
        const taskRepository = new InMemoryReservationTaskRepository();
        const reservationService = new ReservationService(
            reservationDatabase,
            tableDatabase,
            {
                opens: new TimeOfDay(17, 30),
                lastSeating: new TimeOfDay(20, 30),
                seatingDuration: dayjs.duration({minutes: 100}),
            } as Configuration,
            taskRepository
        );

        it('should throw BadRequest when no tables are available', async () => {
            const reservationDTO = new ReservationDTO('2023-03-11 19:00', someEmail, someName, 5);
            const reservation = reservationService.validateReservation(reservationDTO);
            await expect(reservationService.applyReservation(reservation)).rejects.toThrow(BadRequest);
        });

        it('should throw TooManyReservationError when too many reservations are made', async () => {
            await tableDatabase.upsert(new TableDto({minCapacity: 1, maxCapacity: 10, name: "Test Table", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP", id: "1"}));
            await reservationDatabase.create(new ReservationDTO('2023-03-11 19:00', someEmail, someName, 5, [{tableId: "1"}]));
            const reservation = new ReservationImpl('2023-03-11 19:00', someEmail, someName, 5);
            await expect(reservationService.applyReservation(reservation)).rejects.toThrow(TooManyReservationError);
        });

        it('should persist only the selected table assignment for a reservation', async () => {
            await tableDatabase.upsert(new TableDto({minCapacity: 1, maxCapacity: 2, name: "Small", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP", id: "small"}));
            await tableDatabase.upsert(new TableDto({minCapacity: 1, maxCapacity: 4, name: "Large", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP", id: "large"}));

            const reservation = new ReservationImpl('2023-03-12 19:00', 'single-table@test.com', someName, 2);
            await reservationService.applyReservation(reservation);

            const storedReservations = await reservationDatabase.read(new Date('2023-03-12 19:00'));
            const stored = storedReservations.find(entry => entry.email === 'single-table@test.com');

            expect(stored).toBeDefined();
            expect(stored?.tables).toEqual([{tableId: 'small'}]);
        });

        it('should create system tasks for stored and unknown tables', async () => {
            await tableDatabase.deleteAll();
            await tableDatabase.upsert(new TableDto({
                minCapacity: 1,
                maxCapacity: 2,
                name: "Stored",
                communityTable: false,
                shape: "square",
                isActive: true,
                setupStatus: "STORED",
                id: "stored"
            }));
            await tableDatabase.upsert(new TableDto({
                minCapacity: 1,
                maxCapacity: 2,
                name: "Unknown",
                communityTable: false,
                shape: "square",
                isActive: true,
                setupStatus: "UNKNOWN",
                id: "unknown"
            }));

            const reservation = new ReservationImpl('2030-03-12 19:00', 'tasks@test.com', someName, 4);
            await reservationService.applyReservation(reservation);

            const tasks = await taskRepository.list();
            expect(tasks.map(task => task.taskType).sort()).toEqual([
                "CLARIFY_TABLE_STATUS",
                "PREPARE_COMBINATION",
                "PREPARE_TABLE"
            ]);
            expect(tasks.every(task => task.reservationId === reservation.id)).toBe(true);
            expect(tasks.every(task => task.createdBy === "system")).toBe(true);
        });
    });
})