import {someUserId} from "../auth/auth.test.fixture";
import {Request} from 'express';
import {changeTableStatusRoute, getTablesRoute} from "./table.routes";
import {InMemoryEventStore} from "./history/event.repository";
import {InMemoryReservationRepository} from "../reservation/reservation.repository";
import {TableConcurrencyError} from "../error/errorHandling";
import {createResponse, sentJson, stubServices} from "../http/http.test.fixture";

describe('table routes', () => {
  let reservationRepository: InMemoryReservationRepository;
  let tableEvents: InMemoryEventStore;
  let firstTable: Awaited<ReturnType<typeof stubServices>>['firstTable'];

  beforeEach(async () => {
    ({reservationRepository, tableEvents, firstTable} = await stubServices());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('lists tables', async () => {
    const req = {} as Request;
    const res = createResponse();

    await getTablesRoute()(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
    const responseBody = sentJson(res);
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
    const responseBody = sentJson(res);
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
    const responseBody = sentJson(res);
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
      id: 'r1', at: new Date(), userId: someUserId, quantity: 2, tables: [{tableId: table.id}]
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
