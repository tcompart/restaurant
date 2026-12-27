import {someUserId} from "./auth/auth.test.fixture";
import request from "supertest";
import app from "./app";
import os from "node:os";
import * as services from "./bootstrap/service-injection";
import {getConfiguration, getTableEventStore} from "./bootstrap/service-injection";
import {InMemoryEventStore} from "./table/history/event.repository";
import {storeTable} from "./table/table.test.fixture";
import TableInitializationService from "./table/table.initialization.service";
import {InMemoryReservationRepository} from "./reservation/reservation.repository";
import {AuthController} from "./auth/auth.controller";
import {AuthService} from "./auth/auth.service";
import {InMemoryAuthenticationRepository} from "./auth/auth.repository";
import {createKeyRingFromEnv, createSecurityCodec} from "./auth/encryption/security";
import * as authRoutes from "./auth/auth.routes";

describe('Restaurant', () => {

  let host = os.hostname().toLowerCase();

  beforeEach(async () => {
    const codec = createSecurityCodec(createKeyRingFromEnv({
      ACTIVE_KEY_ID: "test",
      APP_MASTER_KEYS: `test:${Buffer.alloc(32, 1).toString("base64url")}`
    }));
    const controller = new AuthController(new AuthService(
        new InMemoryAuthenticationRepository(), codec, "test-secret-with-at-least-32-bytes"
    ));
    jest.spyOn(controller, "verifyToken").mockResolvedValue({id: someUserId, name: "Test", roles: ["STAFF"]});
    jest.spyOn(authRoutes, "getAuthController").mockReturnValue(controller);
    await new TableInitializationService(getTableEventStore())
        .initializeTables(getConfiguration().tables);
  });

  afterEach(() => jest.restoreAllMocks());

  test('says Hello World', async () => {
    const result = await request(app)
      .get('/')
      .expect('Content-Type', /json/)
      .expect(200);
    expect(result.body).toStrictEqual({
      "links": [
        {
          "href": `http://${host}:3000/auth/register`,
          "rel": "urn:register",
        },
        {
          "href": `http://${host}:3000/auth/verify`,
          "rel": "urn:completeRegistration",
        },
        {
          "href": `http://${host}:3000/auth/login`,
          "rel": "urn:login",
        },
        {
          "href": `http://${host}:3000/auth/verify`,
          "rel": "urn:verifyToken",
        },
        {
          "href": `http://${host}:3000/reservations`,
          "rel": "urn:addReservation",
        },
        {
          "href": `http://${host}:3000/reservations`,
          "rel": "urn:reservations",
        },
        {
          "href": `http://${host}:3000/reservations/availability`,
          "rel": "urn:reservationAvailability",
        },
        {
          "href": `http://${host}:3000/reservations/calendar`,
          "rel": "urn:reservationCalendar",
        },
        {
          "href": `http://${host}:3000/reservations/{id}`,
          "rel": "urn:reservation",
        },
        {
          "href": `http://${host}:3000/reservations/{id}/status`,
          "rel": "urn:changeReservationStatus",
        },
        {
          "href": `http://${host}:3000/tables`,
          "rel": "urn:tables",
        },
        {
          "href": `http://${host}:3000/tables/{tableId}/status`,
          "rel": "urn:changeTableStatus",
        },
        {
          "href": `http://${host}:3000/zones`,
          "rel": "urn:zones",
        },
        {
          "href": `http://${host}:3000/zones/{zoneId}`,
          "rel": "urn:updateZone",
        },
        {
          "href": `http://${host}:3000/layouts`,
          "rel": "urn:layouts",
        },
        {
          "href": `http://${host}:3000/layouts/{layoutId}`,
          "rel": "urn:layout",
        },
        {
          "href": `http://${host}:3000/layouts/{layoutId}/placements`,
          "rel": "urn:updateLayoutPlacements",
        },
        {
          "href": `http://${host}:3000/floorplan`,
          "rel": "urn:floorPlan",
        },
        {
          "href": `http://${host}:3000/tables/tasks`,
          "rel": "urn:reservationTasks",
        },
        {
          "href": `http://${host}:3000/tables/tasks/{taskId}/complete`,
          "rel": "urn:completeReservationTask",
        }
      ]});
  });

  test('application is an http app', async () => {
    await request(app)
        .get('/')
        .expect('Content-Type', /json/)
        .expect(200)
        .then(res => {
          expect(res.body.links).toEqual(expect.arrayContaining([
            expect.objectContaining({rel: "urn:addReservation"})
          ]));
        });
  });

  test('post reservation with wrong fields is punished with 400 bad request', async () => {
    const reservation = {
      date: "2023-03-10 19:00",
      userId: someUserId,
      quantity: 0
    };
    await request(app)
      .post('/reservations')
      .auth("test", {type: "bearer"})
      .send(reservation)
      .expect(400)
      .expect('Bad request.');
  })

  test('post reservation with valid json request', async () => {
    const reservation = {
      at: "2023-08-30 10:00",
      userId: someUserId,
      quantity: 1
    };
    await request(app)
      .post('/reservations')
      .auth("test", {type: "bearer"})
      .send(reservation)
      .expect(201)
      .expect(res => expect(res.body).toEqual({
        msg: "Reservation accepted.",
        id: expect.any(String),
        status: "PENDING"
      }));
  })

  test('confirms and cancels a reservation through the HTTP API', async () => {
    const created = await request(app)
      .post('/reservations')
      .auth("test", {type: "bearer"})
      .send({at: "2023-08-30 12:00", userId: someUserId, quantity: 1})
      .expect(201);
    const id = created.body.id;

    await request(app).patch(`/reservations/${id}/status`).auth("test", {type: "bearer"}).send({status: "CONFIRMED"}).expect(200);
    await request(app).patch(`/reservations/${id}/status`).auth("test", {type: "bearer"}).send({status: "CANCELLED"}).expect(200);
    await request(app).patch(`/reservations/${id}/status`).auth("test", {type: "bearer"}).send({status: "CONFIRMED"}).expect(409);

    const result = await request(app).get(`/reservations/${id}`).auth("test", {type: "bearer"}).expect(200);
    expect(result.body.reservation).toMatchObject({id, status: "CANCELLED"});
  });

  test('checks reservation availability through the HTTP API', async () => {
    const at = new Date();
    at.setDate(at.getDate() + 1);
    at.setHours(12, 0, 0, 0);

    await request(app)
      .get('/reservations/availability')
      .query({
        at: at.toISOString(),
        quantity: 4,
      })
      .expect(200)
      .expect({available: true});
  });

  test('checks calendar availability using query parameters', async () => {
    const from = new Date();
    from.setDate(from.getDate() + 1);
    from.setHours(12, 0, 0, 0);
    const to = new Date(from);
    to.setHours(14, 0, 0, 0);
    const expectedSlots = [0, 30, 60, 90].map(minutes =>
      new Date(from.getTime() + minutes * 60_000).toISOString()
    );

    await request(app)
      .get('/reservations/calendar')
      .query({from: from.toISOString(), to: to.toISOString(), quantity: '4'})
      .expect(200)
      .expect({available: expectedSlots});
  });

  test('rejects repeated calendar query parameters', async () => {
    const from = new Date();
    from.setDate(from.getDate() + 1);
    from.setHours(12, 0, 0, 0);
    const to = new Date(from);
    to.setHours(14, 0, 0, 0);

    await request(app)
      .get('/reservations/calendar')
      .query({from: [from.toISOString(), from.toISOString()], to: to.toISOString(), quantity: '4'})
      .expect(400)
      .expect('Bad request.');
  });

  test('a reservation is visible to subsequent availability and calendar requests', async () => {
    const database = new InMemoryReservationRepository();
    const tableDatabase = new InMemoryEventStore();
    await storeTable(tableDatabase, {maxCapacity: 10, name: 'Test Table', shape: 'square', setupStatus: 'SET_UP'});
    const repository = jest.spyOn(services, 'getReservationRepository').mockReturnValue(database);
    const tableRepository = jest.spyOn(services, 'getTableEventStore').mockReturnValue(tableDatabase);
    try {
      const at = new Date();
      at.setDate(at.getDate() + 1);
      at.setHours(12, 0, 0, 0);
      const to = new Date(at);
      to.setHours(14, 0, 0, 0);

      await request(app)
        .post('/reservations')
        .auth("test", {type: "bearer"})
        .send({at: at.toISOString(), userId: someUserId, quantity: 10})
        .expect(201);

      await request(app)
        .get('/reservations/availability')
        .query({at: at.toISOString(), quantity: '1'})
        .expect(200)
        .expect({available: false});

      await request(app)
        .get('/reservations/calendar')
        .query({from: at.toISOString(), to: to.toISOString(), quantity: '1'})
        .expect(200)
        .expect({available: []});
    } finally {
      repository.mockRestore();
      tableRepository.mockRestore();
    }
  });

  test('calendar excludes slots overlapping a reservation before from', async () => {
    const database = new InMemoryReservationRepository();
    const repository = jest.spyOn(services, 'getReservationRepository').mockReturnValue(database);
    try {
      const reservationAt = new Date();
      reservationAt.setDate(reservationAt.getDate() + 1);
      reservationAt.setHours(11, 30, 0, 0);
      const from = new Date(reservationAt);
      from.setHours(12, 0, 0, 0);
      const to = new Date(from);
      to.setHours(14, 0, 0, 0);

      await request(app)
        .post('/reservations')
        .auth("test", {type: "bearer"})
        .send({at: reservationAt.toISOString(), userId: someUserId, quantity: 10})
        .expect(201);

      await request(app)
        .get('/reservations/calendar')
        .query({from: from.toISOString(), to: to.toISOString(), quantity: '1'})
        .expect(200)
        .expect({available: [new Date(from.getTime() + 90 * 60_000).toISOString()]});
    } finally {
      repository.mockRestore();
    }
  });
});
