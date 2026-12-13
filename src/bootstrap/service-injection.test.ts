import {closeDatabaseConnections, getReservationRepository, getTableRepository} from "./service-injection";
import {Reservation, ReservationImpl} from "../reservation/reservation";
import {DatabaseReservationRepository, InMemoryReservationRepository} from "../reservation/reservation.repository";

describe('service-injection', () => {

  const today = new Date();

  const reservation = {
    at: today,
    email: 'my@mail.com'
  } as Reservation;

  test('creates by default FakeDatabase', () => {
    const database = getReservationRepository();
    expect(database).toBeInstanceOf(InMemoryReservationRepository);
  });

  test('reuses the fake database between requests outside PROD', () => {
    const previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      expect(getReservationRepository()).toBeInstanceOf(InMemoryReservationRepository);
    } finally {
      if (previousEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousEnv;
    }
  });

  async function withEnv(env: {NODE_ENV?: string; DATABASE_URL?: string}, run: () => Promise<void>) {
    const previous = {NODE_ENV: process.env.NODE_ENV, DATABASE_URL: process.env.DATABASE_URL};
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      await run();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  test.each(['PROD', 'prod'])('uses the database repository when NODE_ENV is %s', async nodeEnv => {
    await withEnv({NODE_ENV: nodeEnv, DATABASE_URL: 'postgresql://user:secret@db.example:5432/restaurant'}, async () => {
      try {
        expect(getReservationRepository()).toBeInstanceOf(DatabaseReservationRepository);
      } finally {
        await closeDatabaseConnections();
      }
    });
  });

  test('shares one database connection pool per process in PROD', async () => {
    await withEnv({NODE_ENV: 'PROD', DATABASE_URL: 'postgresql://user:secret@db.example:5432/restaurant'}, async () => {
      try {
        expect(getReservationRepository()).toBe(getReservationRepository());
        expect(getTableRepository()).toBe(getTableRepository());
      } finally {
        await closeDatabaseConnections();
      }
      expect(getTableRepository()).not.toBe(undefined);
      await closeDatabaseConnections();
    });
  });

  test('refuses to start in PROD without DATABASE_URL', async () => {
    await withEnv({NODE_ENV: 'PROD', DATABASE_URL: undefined}, async () => {
      expect(() => getReservationRepository()).toThrow('DATABASE_URL must be set when NODE_ENV is PROD');
    });
  });

  test('can create and store reservations', () => {
    const database = new InMemoryReservationRepository();
    database.create(reservation);
    expect(database[0]).toBeInstanceOf(ReservationImpl);
    expect(database[0].email).toBe('my@mail.com');
    expect(database[0].id).toBeDefined();
  })

  test('can find created reservations', async () => {
    const database = new InMemoryReservationRepository();
    await database.create(reservation);
    const reservations =  database.read(today);
    await expect(reservations).resolves.toHaveLength(1);
    const stored = database.pop();
    expect(stored?.email).toBe('my@mail.com');
  });

  test('can delete created reservations', async () => {
    const database = new InMemoryReservationRepository();
    await database.create(reservation);
    const id = database[0].id;
    if (id == null) throw new Error('Expected reservation to have an id');
    const foundReservation = await database.delete(id);
    expect(foundReservation?.id).toBe(id);
    expect(database).toHaveLength(0);
  });
});