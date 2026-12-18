import {Request, Response} from "express";
import * as services from "../bootstrap/service-injection";
import {InMemoryEventStore} from "../table/history/event.repository";
import {TableViewService} from "../table/history/table.view.service";
import {storeTable} from "../table/table.test.fixture";
import {InMemoryReservationTaskRepository} from "../reservationTask/reservation.task.repository";
import {InMemoryReservationRepository} from "../reservation/reservation.repository";

export function createResponse(): Response {
    return {
        setHeader: jest.fn(),
        status: jest.fn().mockReturnThis(),
        send: jest.fn().mockReturnThis()
    } as unknown as Response;
}

export function createQueryRequest(query: Request['query']): Request {
    return {query} as unknown as Request;
}

export function sentJson(res: Response) {
    return JSON.parse(jest.mocked(res.send).mock.calls[0][0]);
}

export async function stubServices() {
    const reservationRepository = new InMemoryReservationRepository();
    const tableEvents = new InMemoryEventStore();
    const taskRepository = new InMemoryReservationTaskRepository();
    jest.spyOn(services, 'getReservationRepository').mockReturnValue(reservationRepository);
    jest.spyOn(services, 'getTableEventStore').mockReturnValue(tableEvents);
    jest.spyOn(services, 'getReservationTaskRepository').mockReturnValue(taskRepository);
    await storeTable(tableEvents, {minCapacity: 1, maxCapacity: 10, name: 'Test Table', communityTable: false, shape: 'square', isActive: true, setupStatus: 'SET_UP'});
    const firstTable = async () => (await new TableViewService(tableEvents).getAllTables())[0];
    return {reservationRepository, tableEvents, taskRepository, firstTable};
}
