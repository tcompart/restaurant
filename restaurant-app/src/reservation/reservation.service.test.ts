import {someUserId} from "../auth/auth.test.fixture";
import ReservationService from "./reservation.service";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import {storeTables} from "../table/table.test.fixture";
import {TableDto} from "../table/table";
import dayjs from "dayjs";
import {InMemoryReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {InMemoryReservationRepository} from "./reservation.repository";
import {Configuration} from "../configuration/configuration";
import {ReservationDTO, ReservationImpl} from "./reservation";
import {TimeOfDay} from "../time/timeOfDay";
import {
    BadRequest,
    ForbiddenError,
    ReservationNotFoundError,
    ReservationStatusChangeError,
    TooManyReservationError
} from "../error/errorHandling";

const duration = require('dayjs/plugin/duration')
dayjs.extend(duration)

describe('ReservationService', () => {

    describe('validateReservation', () => {

        const reservationDatabase = new InMemoryReservationRepository();
        const tableDatabase = new InMemoryEventStore();
        const taskRepository = new InMemoryReservationTaskRepository();
        const reservationService = new ReservationService(reservationDatabase, new TableViewService(tableDatabase), {} as Configuration, taskRepository);


        it.each([
            '99-2343-2343:32894;:343',
            'hallo',
            '',
            '2023-02-31 10:00',
        ])(' requires to fail on invalid date %p', async (invalidDate) => {
            const reservationDTO = new ReservationDTO(invalidDate, someUserId, 5);
            expect(() => reservationService.validateReservation(reservationDTO)).toThrow(invalidDate + " is not a valid date");
        });

        it('not allowed without a userId', async () => {
            expect(() => reservationService.validateReservation(new ReservationDTO(new Date('2023-03-11 19:00').toISOString(), '', 5))).toThrow("userId needs to be defined.");
        });
    });


    describe('status', () => {
        let repository: InMemoryReservationRepository;
        let service: ReservationService;

        beforeEach(() => {
            repository = new InMemoryReservationRepository();
            service = new ReservationService(repository, new TableViewService(new InMemoryEventStore()), {} as Configuration, new InMemoryReservationTaskRepository(), {kind: "all"});
        });

        test('does not expose reservation data without an authenticated scope', async () => {
            const repository = new InMemoryReservationRepository();
            const service = new ReservationService(repository, new TableViewService(new InMemoryEventStore()),
                {} as Configuration, new InMemoryReservationTaskRepository());
            const at = new Date();
            await expect(service.getReservations(at, at)).rejects.toBeInstanceOf(ForbiddenError);
            await expect(service.getById("reservation")).rejects.toBeInstanceOf(ForbiddenError);
        });

        const createReservation = () => repository.create(new ReservationImpl(new Date(2030, 0, 15, 12, 0), someUserId, 2));

        test('changes the status along an allowed transition', async () => {
            const {id} = await createReservation();

            await expect(service.changeStatus(id, 'CONFIRMED')).resolves.toMatchObject({id, status: 'CONFIRMED'});
        });

        test('rejects a transition that is not allowed and keeps the status', async () => {
            const {id} = await createReservation();

            await expect(service.changeStatus(id, 'SEATED')).rejects.toThrow(ReservationStatusChangeError);
            await expect(service.getById(id)).resolves.toMatchObject({status: 'PENDING'});
        });

        test('rejects the change when the status was changed concurrently', async () => {
            const {id} = await createReservation();
            jest.spyOn(repository, 'changeStatus').mockResolvedValueOnce(false);

            await expect(service.changeStatus(id, 'CONFIRMED')).rejects.toThrow(ReservationStatusChangeError);
        });

        test('rejects a status change of an unknown reservation', async () => {
            await expect(service.changeStatus('unknown', 'CONFIRMED')).rejects.toThrow(ReservationNotFoundError);
        });

        test('finds a reservation by id', async () => {
            const {id} = await createReservation();

            await expect(service.getById(id)).resolves.toMatchObject({id, status: 'PENDING'});
            await expect(service.getById('unknown')).rejects.toThrow(ReservationNotFoundError);
        });
    });

    describe('reserve', () => {
        let reservationDatabase: InMemoryReservationRepository;
        let tableDatabase: InMemoryEventStore;
        let taskRepository: InMemoryReservationTaskRepository;
        let reservationService: ReservationService;

        beforeEach(() => {
            reservationDatabase = new InMemoryReservationRepository();
            tableDatabase = new InMemoryEventStore();
            taskRepository = new InMemoryReservationTaskRepository();
            reservationService = new ReservationService(
                reservationDatabase,
                new TableViewService(tableDatabase),
                {
                    opens: new TimeOfDay(17, 30),
                    lastSeating: new TimeOfDay(20, 30),
                    seatingDuration: dayjs.duration({minutes: 100}),
                } as Configuration,
                taskRepository
            );
        });

        it('should throw BadRequest when no tables are available', async () => {
            const reservationDTO = new ReservationDTO('2023-03-11 19:00', someUserId, 5);
            const reservation = reservationService.validateReservation(reservationDTO);
            await expect(reservationService.applyReservation(reservation)).rejects.toThrow(BadRequest);
        });

        it('should throw TooManyReservationError when too many reservations are made', async () => {
            await storeTables(tableDatabase, new TableDto({minCapacity: 1, maxCapacity: 10, name: "Test Table", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP", id: "1"}));
            await reservationDatabase.create(new ReservationDTO('2023-03-11 19:00', someUserId, 5, [{tableId: "1"}]));
            const reservation = new ReservationImpl('2023-03-11 19:00', someUserId, 5);
            await expect(reservationService.applyReservation(reservation)).rejects.toThrow(TooManyReservationError);
        });

        it('should persist only the selected table assignment for a reservation', async () => {
            await storeTables(tableDatabase, new TableDto({minCapacity: 1, maxCapacity: 2, name: "Small", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP", id: "small"}));
            await storeTables(tableDatabase, new TableDto({minCapacity: 1, maxCapacity: 4, name: "Large", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP", id: "large"}));

            const reservation = new ReservationImpl('2023-03-12 19:00', someUserId, 2);
            await reservationService.applyReservation(reservation);

            const storedReservations = await reservationDatabase.read(new Date('2023-03-12 19:00'));
            const stored = storedReservations.find((entry: Object) => entry instanceof ReservationImpl && entry.userId === someUserId);

            expect(stored).toBeDefined();
            expect(stored?.tables).toEqual([{tableId: 'small'}]);
        });

        it('should create system tasks for stored and unknown tables', async () => {
            await storeTables(tableDatabase, new TableDto({
                minCapacity: 1,
                maxCapacity: 2,
                name: "Stored",
                communityTable: false,
                shape: "square",
                isActive: true,
                setupStatus: "STORED",
                id: "stored"
            }));
            await storeTables(tableDatabase, new TableDto({
                minCapacity: 1,
                maxCapacity: 2,
                name: "Unknown",
                communityTable: false,
                shape: "square",
                isActive: true,
                setupStatus: "UNKNOWN",
                id: "unknown"
            }));

            const reservation = new ReservationImpl('2030-03-12 19:00', someUserId, 4);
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