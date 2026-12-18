import {Request, Response} from 'express';
import {
  changeReservationStatusRoute,
  changeTableStatusRoute,
  completeReservationTaskRoute,
  createAvailabilityRoute,
  createCalendarRoute,
  createReservationRoute,
  getReservationRoute,
  getReservationTasksRoute,
  getTablesRoute,
} from "./routes";
import {InMemoryEventStore} from "./table/history/event.repository";
import {TableViewService} from "./table/history/table.view.service";
import {changeSetupStatus, storeTable} from "./table/table.test.fixture";
import * as services from "./bootstrap/service-injection";
import {InMemoryReservationTaskRepository} from "./reservationTask/reservation.task.repository";
import {InMemoryReservationRepository} from "./reservation/reservation.repository";
import {ReservationDTO} from "./reservation/reservation";
import {TableConcurrencyError} from "./error/errorHandling";

function createResponse(): Response {
  return {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    send: jest.fn().mockReturnThis()
  } as unknown as Response;
}

function createQueryRequest(query: Request['query']): Request {
  return {query} as unknown as Request;
}

describe('routes', () => {
  let taskRepository: InMemoryReservationTaskRepository;
  let reservationRepository: InMemoryReservationRepository;
  let tableEvents: InMemoryEventStore;

  const firstTable = async () => (await new TableViewService(tableEvents).getAllTables())[0];

  beforeEach(async () => {
    reservationRepository = new InMemoryReservationRepository();
    jest.spyOn(services, 'getReservationRepository').mockReturnValue(reservationRepository);
    tableEvents = new InMemoryEventStore();
    jest.spyOn(services, 'getTableEventStore').mockReturnValue(tableEvents);
    taskRepository = new InMemoryReservationTaskRepository();
    jest.spyOn(services, 'getReservationTaskRepository').mockReturnValue(taskRepository);
    await storeTable(tableEvents, {minCapacity: 1, maxCapacity: 10, name: 'Test Table', communityTable: false, shape: 'square', isActive: true, setupStatus: 'SET_UP'});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('createReservationRoute', () => {
    test('can be created', () => {
      const reservationRoute = createReservationRoute();
      expect(reservationRoute).toBeDefined();
    });

    test('accepts a valid reservation', async () => {
      const reservationAt = new Date();
      reservationAt.setDate(reservationAt.getDate() + 1);
      reservationAt.setHours(12, 0, 0, 0);
      const req = {
        body: {
          at: reservationAt.toISOString(),
          email: 'my@mail.com',
          name: 'Test Guest',
          quantity: 2
        }
      } as Request;
      const res = createResponse();

      await createReservationRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(JSON.parse(jest.mocked(res.send).mock.calls[0][0])).toEqual({
        msg: 'Reservation accepted.',
        id: expect.any(String),
        status: 'PENDING'
      });
    });

    test('rejects a reservation without a date', async () => {
      const req = {
        body: {email: 'my@mail.com', name: 'Test Guest', quantity: 2}
      } as Request;
      const res = createResponse();

      await createReservationRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith('Bad request.');
    });

    test('rejects a reservation without an email', async () => {
      const req = {
        body: {at: new Date().toISOString(), name: 'Test Guest', quantity: 2}
      } as Request;
      const res = createResponse();

      await createReservationRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith('Bad request.');
    });
  });

  describe('createAvailabilityRoute', () => {

    test('reports availability for a valid date and party size', async () => {
      const at = new Date();
      at.setDate(at.getDate() + 1);
      at.setHours(12, 0, 0, 0);
      const req = createQueryRequest({at: at.toISOString(), quantity: '4'});
      const res = createResponse();

      await createAvailabilityRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(JSON.stringify({available: true}));
    });

    test('reports unavailable when the party exceeds table capacity', async () => {
      const at = new Date();
      at.setDate(at.getDate() + 1);
      at.setHours(12, 0, 0, 0);
      const req = createQueryRequest({at: at.toISOString(), quantity: '11'});
      const res = createResponse();

      await createAvailabilityRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(JSON.stringify({available: false}));
    });

    test.each([
      ['invalid date', {at: '2026-02-31T12:00:00.000Z', quantity: '2'}],
      ['missing party size', {at: new Date().toISOString()}],
      ['zero party size', {at: new Date().toISOString(), quantity: '0'}],
      ['fractional party size', {at: new Date().toISOString(), quantity: '1.5'}],
      ['repeated at', {at: [new Date().toISOString(), new Date().toISOString()], quantity: '2'}],
      ['repeated party size', {at: new Date().toISOString(), quantity: ['2', '4']}]
    ])('rejects availability request with %s', async (_description, query) => {
      const req = createQueryRequest(query);
      const res = createResponse();

      await createAvailabilityRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith('Bad request.');
    });

    test('reports a missing availability date explicitly', async () => {
      const req = createQueryRequest({quantity: '2'});
      const res = createResponse();

      await createAvailabilityRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith(JSON.stringify({error: "Missing required field 'at'."}));
    });
  });

  describe('createCalendarRoute', () => {

    const from = new Date();
    from.setDate(from.getDate() + 1);
    from.setHours(12, 0, 0, 0);
    const to = new Date(from);
    to.setHours(14, 0, 0, 0);

    test('reports availability for multiple dates and party size', async () => {
      const req = createQueryRequest({from: from.toISOString(), to: to.toISOString(), quantity: '4'});
      const res = createResponse();

      await createCalendarRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);

      const expectedSlots = [0, 30, 60, 90].map(minutes =>
          new Date(from.getTime() + minutes * 60_000).toISOString()
      );

      expect(responseBody).toEqual({available: expectedSlots});
    });

    test('reports unavailable when the party exceeds table capacity', async () => {
      const req = createQueryRequest({from: from.toISOString(), to: to.toISOString(), quantity: '11'});
      const res = createResponse();

      await createCalendarRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(JSON.stringify({available: []}));
    });

    test.each([
      ['invalid date', {from: '2026-02-31T12:00:00.000Z', to: '2026-02-32T12:00:00.000Z', quantity: '2'}],
      ['missing party size', {from: from.toISOString(), to: to.toISOString()}],
      ['zero party size', {from: from.toISOString(), to: to.toISOString(), quantity: '0'}],
      ['fractional party size', {from: from.toISOString(), to: to.toISOString(), quantity: '1.5'}],
      ['empty party size', {from: from.toISOString(), to: to.toISOString(), quantity: ''}],
      ['non-numeric party size', {from: from.toISOString(), to: to.toISOString(), quantity: '4people'}],
      ['repeated from', {from: [from.toISOString(), from.toISOString()], to: to.toISOString(), quantity: '2'}],
      ['repeated to', {from: from.toISOString(), to: [to.toISOString(), to.toISOString()], quantity: '2'}],
      ['repeated party size', {from: from.toISOString(), to: to.toISOString(), quantity: ['2', '4']}]
    ])('rejects availability request with %s', async (_description, query) => {
      const req = createQueryRequest(query);
      const res = createResponse();

      await createCalendarRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith('Bad request.');
    });

    test.each([
      ['both dates', {quantity: '2'}],
      ['from', {to: to.toISOString(), quantity: '2'}],
      ['to', {from: from.toISOString(), quantity: '2'}]
    ])('reports missing %s explicitly', async (_description, query) => {
      const req = createQueryRequest(query);
      const res = createResponse();

      await createCalendarRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith(JSON.stringify({error: "Missing required field 'from' or 'to'."}));
    });
  });

  describe('table routes', () => {
    test('lists tables', async () => {
      const req = {} as Request;
      const res = createResponse();

      await getTablesRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
      expect(responseBody.tables).toHaveLength(1);
      expect(responseBody.tables[0].name).toBe('Test Table');
    });

    test('updates table status', async () => {
      const table = await firstTable();
      const req = {
        params: {tableId: table.id},
        body: {name: table.name, isActive: true, reason: 'Prepared', tableStatus: 'SET_UP'}
      } as unknown as Request;
      const res = createResponse();

      await changeTableStatusRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
      expect(responseBody.table.setupStatus).toBe('SET_UP');
    });

    test('switches a table to a community table', async () => {
      const table = await firstTable();
      const req = {
        params: {tableId: table.id},
        body: {name: table.name, isActive: true, reason: 'Umbau', communityTable: true}
      } as unknown as Request;
      const res = createResponse();

      await changeTableStatusRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
      expect(responseBody.table.isCommunityTable).toBe(true);
    });

    test('rejects a community table flag that is not a boolean', async () => {
      const table = await firstTable();
      const req = {
        params: {tableId: table.id},
        body: {name: table.name, isActive: true, reason: 'Umbau', communityTable: 'yes'}
      } as unknown as Request;
      const res = createResponse();

      await changeTableStatusRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test('rejects a table change blocked by future reservations with 409', async () => {
      const table = await firstTable();
      jest.spyOn(reservationRepository, 'read').mockResolvedValue([{
        id: 'r1', at: new Date(), email: 'a@example.com', name: 'A', quantity: 2, tables: [{tableId: table.id}]
      }]);
      const req = {
        params: {tableId: table.id},
        body: {name: table.name, isActive: false, reason: 'Defekt'}
      } as unknown as Request;
      const res = createResponse();

      await changeTableStatusRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.send).toHaveBeenCalledWith('Table change is blocked by future reservations.');
    });

    test('does not echo the table id in a conflict response', async () => {
      const table = await firstTable();
      jest.spyOn(tableEvents, 'append').mockRejectedValueOnce(new TableConcurrencyError('<script>alert(1)</script>'));
      const req = {
        params: {tableId: table.id},
        body: {name: 'Bar', isActive: true, reason: 'Renamed'}
      } as unknown as Request;
      const res = createResponse();

      await changeTableStatusRoute()(req, res);

      expect(res.send).toHaveBeenCalledWith('Table was changed concurrently. Please retry.');
    });

    test('rejects a concurrent table change with 409', async () => {
      const table = await firstTable();
      jest.spyOn(tableEvents, 'append').mockRejectedValueOnce(new TableConcurrencyError(table.id));
      const req = {
        params: {tableId: table.id},
        body: {name: 'Bar', isActive: true, reason: 'Renamed'}
      } as unknown as Request;
      const res = createResponse();

      await changeTableStatusRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(409);
    });
  });

  describe('reservation status routes', () => {
    const createReservation = async () =>
      (await reservationRepository.create(new ReservationDTO(new Date(2030, 0, 15, 12, 0).toISOString(), 'g@example.com', 'Guest', 2))).id;

    const statusRequest = (id: string, body: unknown) => ({params: {id}, body} as unknown as Request);

    test('changes the status of a reservation', async () => {
      const id = await createReservation();
      const res = createResponse();

      await changeReservationStatusRoute()(statusRequest(id, {status: 'CONFIRMED'}), res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(JSON.parse(jest.mocked(res.send).mock.calls[0][0]).reservation).toMatchObject({id, status: 'CONFIRMED'});
    });

    test.each([
      ['a missing status', {}],
      ['an unknown status', {status: 'DONE'}]
    ])('rejects %s with 400', async (_, body) => {
      const id = await createReservation();
      const res = createResponse();

      await changeReservationStatusRoute()(statusRequest(id, body), res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    test('rejects a status change that is not allowed with 409', async () => {
      const id = await createReservation();
      const res = createResponse();

      await changeReservationStatusRoute()(statusRequest(id, {status: 'COMPLETED'}), res);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.send).toHaveBeenCalledWith('Reservation status cannot be changed this way.');
    });

    test('reports an unknown reservation with 404', async () => {
      const res = createResponse();

      await changeReservationStatusRoute()(statusRequest('unknown', {status: 'CONFIRMED'}), res);

      expect(res.status).toHaveBeenCalledWith(404);
    });

    test('returns a reservation with its status', async () => {
      const id = await createReservation();
      const res = createResponse();

      await getReservationRoute()({params: {id}} as unknown as Request, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(JSON.parse(jest.mocked(res.send).mock.calls[0][0]).reservation).toMatchObject({id, status: 'PENDING'});
    });

    test('reports an unknown reservation lookup with 404', async () => {
      const res = createResponse();

      await getReservationRoute()({params: {id: 'unknown'}} as unknown as Request, res);

      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('reservation task routes', () => {
    test('lists tasks in range and status', async () => {
      const table = await firstTable();
      await taskRepository.create({
        reservationId: 'reservation-1',
        tableIds: [table.id],
        taskType: 'PREPARE_TABLE',
        reason: 'Prepare table',
        dueAt: new Date('2030-01-15T12:00:00.000Z'),
        createdBy: 'system'
      });
      const req = createQueryRequest({status: 'OPEN', from: '2030-01-15T11:00:00.000Z', to: '2030-01-15T13:00:00.000Z'});
      const res = createResponse();

      await getReservationTasksRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
      expect(responseBody.tasks).toHaveLength(1);
      expect(responseBody.tasks[0].taskType).toBe('PREPARE_TABLE');
    });

    test('completes task', async () => {
      const table = await firstTable();
      const task = await taskRepository.create({
        reservationId: 'reservation-2',
        tableIds: [table.id],
        taskType: 'PREPARE_TABLE',
        reason: 'Prepare table',
        dueAt: new Date('2030-01-15T12:00:00.000Z'),
        createdBy: 'system'
      });
      const req = {params: {taskId: task.id}} as unknown as Request;
      const res = createResponse();

      await completeReservationTaskRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
      expect(responseBody.task.status).toBe('DONE');
    });

    test('returns blockedHints when task completion is blocked', async () => {
      const table = await firstTable();
      const task = await taskRepository.create({
        reservationId: 'reservation-3',
        tableIds: [table.id],
        taskType: 'PREPARE_TABLE',
        reason: 'Prepare table',
        dueAt: new Date('2030-01-15T12:00:00.000Z'),
        createdBy: 'system'
      });

      await changeSetupStatus(tableEvents, table, 'STORED');

      const req = {params: {taskId: task.id}} as unknown as Request;
      const res = createResponse();

      await completeReservationTaskRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(409);
      const responseBody = JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
      expect(responseBody.blockedHints).toEqual([
        expect.objectContaining({
          code: 'TABLE_NOT_SET_UP',
          tableIds: [table.id]
        })
      ]);
    });
  });
});