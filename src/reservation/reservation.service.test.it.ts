
import {ReservationController} from "./reservation.ctlr";
import {TooManyReservationError} from "../error/errorHandling";
import {DatabaseEventRepository} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import {deleteAllTables, saveTable} from "../table/table.test.fixture";
import {TableDto} from "../table/table";
import {createPrismaClient} from "../prisma/client";
import {Prisma} from "@prisma/client";
import {DatabaseReservationRepository} from "./reservation.repository";
import {ReservationDTO, ReservationImpl} from "./reservation";

// simple regexp expression to test if a string is a valid UUID
const validate = (uuid: string): boolean => {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid);
};

describe('reservation', () => {

    describe('repository', () => {

        const prisma = createPrismaClient();
        const repository = new DatabaseReservationRepository(prisma);
        const tableEvents = new DatabaseEventRepository(prisma);
        const tableView = new TableViewService(tableEvents);

        beforeEach(async () => {
            await repository.deleteAll();
            await deleteAllTables(prisma);
            await saveTable(tableEvents, new TableDto({minCapacity: 1, maxCapacity: 10, name: "Test Table", communityTable: false, shape: "square", isActive: true, setupStatus: "SET_UP"}));
        })

        afterAll(async () => {
            await prisma.$disconnect();
        });

        test('create something unusable', async () => {
            await expect(repository.create(null as unknown as ReservationDTO)).rejects.toMatchObject({} as Prisma.PrismaClientValidationError);
        });

        test('create and delete entry', async () => {
           const taskPromise = await repository.create(new ReservationImpl('2023-03-23 19:00', 'my@email.com', 'Franz', 2));
           expect(taskPromise).toHaveProperty("id");
           expect(taskPromise.id).not.toBeNull();
           await expect(repository.delete(taskPromise.id!)).resolves.toMatchObject({id: taskPromise.id});
           expect(validate(taskPromise.id!)).toBe(true);
           await expect(repository.delete(taskPromise.id!)).rejects.toMatchObject({} as Prisma.PrismaClientKnownRequestError);
       });

       test('create multiple and find one', async () => {
           const taskPromise = await repository.create(new ReservationImpl('2023-01-31 19:00', 'my@email.com', 'Dieter', 2))
               .then(() => repository.create(new ReservationImpl('2023-01-31 19:00', 'myself@email.com', 'Holger', 2)))
               .then(() => repository.create(new ReservationImpl('2023-01-31 16:00', 'me@email.com', 'Michael', 2)));
           expect(taskPromise).toHaveProperty("id");
           expect(taskPromise.id).not.toBeNull();

           const date = new Date(2023, 0, 31, 16, 0);
           const reservationsOnDate = await repository.read(date);
           expect(reservationsOnDate).toHaveLength(3);

           expect(reservationsOnDate).toEqual(expect.arrayContaining([
               expect.objectContaining({name: 'Dieter'}),
               expect.objectContaining({name: 'Holger'}),
               expect.objectContaining({name: 'Michael'})
           ]));
       });

       test('reads inclusive bounds across days', async () => {
           const from = new Date(2025, 2, 30, 12, 0);
           const to = new Date(2025, 3, 1, 12, 0);
           for (const [at, name] of [
               [new Date(2025, 2, 30, 11, 0), 'before'],
               [from, 'start'],
               [new Date(2025, 2, 31, 12, 0), 'middle'],
               [to, 'end'],
               [new Date(2025, 3, 1, 13, 0), 'after']
           ] as [Date, string][]) {
               await repository.create(new ReservationImpl(at, 'guest@example.com', name, 1));
           }

           const result = await repository.read(from, to);
           expect(result.map(reservation => reservation.name).sort()).toEqual(['end', 'middle', 'start']);
       });

       test('accepts a future reservation and detects the occupied table', async () => {
           const controller = new ReservationController(repository, tableView);
           const at = new Date();
           at.setDate(at.getDate() + 2);
           at.setHours(12, 0, 0, 0);
           const reservation = new ReservationDTO(at.toISOString(), 'guest@example.com', 'Guest', 10);

           await expect(controller.checkAvailability(at.toISOString(), 1)).resolves.toBe(true);
           await expect(controller.post(reservation)).resolves.toHaveProperty('id');
           await expect(controller.checkAvailability(at.toISOString(), 1)).resolves.toBe(false);
           await expect(controller.post(reservation)).rejects.toBeInstanceOf(TooManyReservationError);
       });

       test('persists the table assignment and blocks a regular table for overlapping reservations', async () => {
           const controller = new ReservationController(repository, tableView);
           const [table] = await tableView.getAllTables();
           const at = new Date(2030, 0, 15, 12, 0);
           const overlap = new Date(2030, 0, 15, 12, 30);

           const saved = await controller.post(new ReservationDTO(at.toISOString(), 'guest@example.com', 'Guest', 2));
           expect(saved.id).toEqual(expect.any(String));
           await expect(controller.checkAvailability(overlap.toISOString(), 1)).resolves.toBe(false);
           await expect(controller.post(new ReservationDTO(overlap.toISOString(), 'other@example.com', 'Other', 1)))
               .rejects.toBeInstanceOf(TooManyReservationError);

           const assignments = await prisma.reservationTable.findMany({
               where: {tableId: table.id},
               select: {reservationId: true, tableId: true, reservation: {select: {quantity: true}}}
           });
           expect(assignments).toEqual([
               {reservationId: saved.id, tableId: table.id, reservation: {quantity: 2}}
           ]);
       });

       test('accepts only one of two concurrent bookings with overlapping start times on a regular table', async () => {
           const controller = new ReservationController(repository, tableView);

           const results = await Promise.allSettled([
               controller.post(new ReservationDTO(new Date(2030, 0, 15, 12, 0).toISOString(), 'first@example.com', 'First', 2)),
               controller.post(new ReservationDTO(new Date(2030, 0, 15, 12, 30).toISOString(), 'second@example.com', 'Second', 2))
           ]);

           expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
           await expect(repository.read(new Date(2030, 0, 15))).resolves.toHaveLength(1);
       });

       test('persists overlapping reservations on a communal table until its capacity is full', async () => {
           await deleteAllTables(prisma);
           const table = await saveTable(tableEvents, new TableDto({minCapacity: 1, maxCapacity: 4, name: "Communal", communityTable: true, shape: "round", isActive: true, setupStatus: "SET_UP"}));

           // table exists and is available for the first reservation
           const controller = new ReservationController(repository, tableView);

           const firstAt = new Date(2030, 0, 15, 12, 0);
           const first = await controller.post(new ReservationDTO(firstAt.toISOString(), 'first@example.com', 'First', 2));
           expect(first.id).toEqual(expect.any(String));

           const secondAt = new Date(2030, 0, 15, 12, 30);
           await expect(controller.checkAvailability(secondAt.toISOString(), 2)).resolves.toBe(true);
           const second = await controller.post(new ReservationDTO(secondAt.toISOString(), 'second@example.com', 'Second', 2));
           expect(second.id).toEqual(expect.any(String));

           await expect(controller.checkAvailability(secondAt.toISOString(), 1)).resolves.toBe(false);
           await expect(controller.post(new ReservationDTO(secondAt.toISOString(), 'third@example.com', 'Third', 1)))
               .rejects.toBeInstanceOf(TooManyReservationError);

           const assignments = await prisma.reservationTable.findMany({
               where: {tableId: table.id},
               select: {reservationId: true, tableId: true, reservation: {select: {quantity: true}}}
           });
           expect(assignments).toHaveLength(2);
           expect(assignments).toEqual(expect.arrayContaining([
               {reservationId: first.id, tableId: table.id, reservation: {quantity: 2}},
               {reservationId: second.id, tableId: table.id, reservation: {quantity: 2}}
           ]));
       });

       test('calendar accounts for reservations before the range and on later days', async () => {
           const first = new Date(2025, 2, 30, 11, 30);
           const later = new Date(2025, 2, 31, 12, 0);
           await repository.create(new ReservationImpl(first, 'guest@example.com', 'first', 10));
           await repository.create(new ReservationImpl(later, 'guest@example.com', 'later', 10));

           const from = new Date(2025, 2, 30, 12, 0);
           const to = new Date(2025, 2, 31, 14, 30);
           const slots = await new ReservationController(repository, tableView)
               .checkAvailabilityFromTo(from.toISOString(), to.toISOString(), 1);

           expect(slots).not.toContainEqual(from);
           expect(slots).not.toContainEqual(later);
           expect(slots).toContainEqual(new Date(2025, 2, 31, 14, 0));
       });
    });

});