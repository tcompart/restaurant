import {Request} from 'express';
import {completeReservationTaskRoute, getReservationTasksRoute} from "./reservation.task.routes";
import {InMemoryEventStore} from "../table/history/event.repository";
import {changeSetupStatus} from "../table/table.test.fixture";
import {InMemoryReservationTaskRepository} from "./reservation.task.repository";
import {createQueryRequest, createResponse, sentJson, stubServices} from "../http/http.test.fixture";

describe('reservation task routes', () => {
  let taskRepository: InMemoryReservationTaskRepository;
  let tableEvents: InMemoryEventStore;
  let firstTable: Awaited<ReturnType<typeof stubServices>>['firstTable'];

  beforeEach(async () => {
    ({taskRepository, tableEvents, firstTable} = await stubServices());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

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
    const responseBody = sentJson(res);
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
    const responseBody = sentJson(res);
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
    const responseBody = sentJson(res);
    expect(responseBody.blockedHints).toEqual([
      expect.objectContaining({
        code: 'TABLE_NOT_SET_UP',
        tableIds: [table.id]
      })
    ]);
  });
});
