import {someUserId} from "../auth/auth.test.fixture";
import {Request} from 'express';
import {
  changeReservationStatusRoute,
  createAvailabilityRoute,
  createCalendarRoute,
  createReservationRoute,
  getReservationRoute,
  getReservationsRoute,
} from "./reservation.routes";
import {InMemoryReservationRepository} from "./reservation.repository";
import {ReservationDTO} from "./reservation";
import {createQueryRequest, createResponse, sentJson, stubServices} from "../http/http.test.fixture";


describe('reservation routes', () => {
  let reservationRepository: InMemoryReservationRepository;
  const user = {id: someUserId, name: 'User', roles: ['USER' as const]};
  const staff = {id: 'staff-id', name: 'Staff', roles: ['STAFF' as const]};

  beforeEach(async () => {
    ({reservationRepository} = await stubServices());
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
        user,
        body: {
          at: reservationAt.toISOString(),
          userId: 'another-user',
          quantity: 2
        }
      } as Request;
      const res = createResponse();

      await createReservationRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(201);
      expect(sentJson(res)).toEqual({
        msg: 'Reservation accepted.',
        id: expect.any(String),
        status: 'PENDING'
      });
      expect(reservationRepository[0]?.userId).toBe(someUserId);
    });

    test('rejects a reservation without a date', async () => {
      const req = {
        user,
        body: {userId: someUserId, quantity: 2}
      } as Request;
      const res = createResponse();

      await createReservationRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.send).toHaveBeenCalledWith('Bad request.');
    });

    test('requires an authenticated user', async () => {
      const req = {
        body: {at: new Date().toISOString(), quantity: 2}
      } as Request;
      const res = createResponse();

      await createReservationRoute()(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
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
      const responseBody = sentJson(res);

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

  describe('getReservationsRoute', () => {
    test('lists occupying reservations', async () => {
      const tomorrowAtNoon = new Date();
      tomorrowAtNoon.setDate(tomorrowAtNoon.getDate() + 1);
      tomorrowAtNoon.setHours(12, 0, 0, 0);
      await reservationRepository.create(new ReservationDTO(tomorrowAtNoon.toISOString(), someUserId, 2));
      const res = createResponse();

      await getReservationsRoute()({user} as Request, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(sentJson(res).reservations).toEqual([expect.objectContaining({userId: someUserId, status: 'PENDING'})]);
    });

    test('reports a failing lookup with 500', async () => {
      jest.spyOn(reservationRepository, 'read').mockRejectedValue(new Error('database unavailable'));
      const res = createResponse();

      await getReservationsRoute()({user} as Request, res);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.status).not.toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith('Internal server error.');
    });
  });

  describe('reservation status routes', () => {
    const createReservation = async () =>
      (await reservationRepository.create(new ReservationDTO(new Date(2030, 0, 15, 12, 0).toISOString(), someUserId, 2))).id;

    const statusRequest = (id: string, body: unknown) => ({params: {id}, body, user: staff} as unknown as Request);

    test('changes the status of a reservation', async () => {
      const id = await createReservation();
      const res = createResponse();

      await changeReservationStatusRoute()(statusRequest(id, {status: 'CONFIRMED'}), res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(sentJson(res).reservation).toMatchObject({id, status: 'CONFIRMED'});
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

      await getReservationRoute()({params: {id}, user} as unknown as Request, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(sentJson(res).reservation).toMatchObject({id, status: 'PENDING'});
    });

    test('reports an unknown reservation lookup with 404', async () => {
      const res = createResponse();

      await getReservationRoute()({params: {id: 'unknown'}, user} as unknown as Request, res);

      expect(res.status).toHaveBeenCalledWith(404);
    });
  });
});
