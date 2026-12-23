import {someUserId} from "../auth/auth.test.fixture";
import {DatabaseUserRepository, InMemoryAuthenticationRepository} from "../auth/auth.repository";
import {closeDatabaseConnections, getAuthPrismaClient, getAuthRepository, getReservationRepository, getTableEventStore} from "./service-injection";
import {Reservation, ReservationImpl} from "../reservation/reservation";
import {DatabaseReservationRepository, InMemoryReservationRepository} from "../reservation/reservation.repository";

describe('service-injection', () => {

  const today = new Date();

  const reservation = {
    at: today,
    userId: someUserId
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

  test('reuses the in-memory authentication repository between requests outside PROD', async () => {
    await withEnv({NODE_ENV: 'test'}, async () => {
      expect(getAuthRepository()).toBeInstanceOf(InMemoryAuthenticationRepository);
      expect(getAuthRepository()).toBe(getAuthRepository());
    });
  });

  async function withEnv(
    env: {NODE_ENV?: string; STORAGE_PROVIDER?: string; RESERVATION_DATABASE_URL?: string; AUTH_DATABASE_URL?: string},
    run: () => Promise<void>
  ) {
    const previous = {
      NODE_ENV: process.env.NODE_ENV,
      STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
      RESERVATION_DATABASE_URL: process.env.RESERVATION_DATABASE_URL,
      AUTH_DATABASE_URL: process.env.AUTH_DATABASE_URL
    };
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

  test('uses database repositories outside PROD when STORAGE_PROVIDER is postgres', async () => {
    await withEnv({
      NODE_ENV: 'LOCAL',
      STORAGE_PROVIDER: 'postgres',
      RESERVATION_DATABASE_URL: 'postgresql://user:secret@db.example:5432/restaurant',
      AUTH_DATABASE_URL: 'postgresql://auth:secret@db.example:5432/restaurant'
    }, async () => {
      try {
        expect(getReservationRepository()).toBeInstanceOf(DatabaseReservationRepository);
        expect(getAuthRepository()).toBeInstanceOf(DatabaseUserRepository);
      } finally {
        await closeDatabaseConnections();
      }
    });
  });

  test.each(['PROD', 'prod'])('uses the database repository when NODE_ENV is %s', async nodeEnv => {
    await withEnv({NODE_ENV: nodeEnv, RESERVATION_DATABASE_URL: 'postgresql://user:secret@db.example:5432/restaurant'}, async () => {
      try {
        expect(getReservationRepository()).toBeInstanceOf(DatabaseReservationRepository);
      } finally {
        await closeDatabaseConnections();
      }
    });
  });

  test('shares one database connection pool per process in PROD', async () => {
    await withEnv({NODE_ENV: 'PROD', RESERVATION_DATABASE_URL: 'postgresql://user:secret@db.example:5432/restaurant'}, async () => {
      try {
        expect(getReservationRepository()).toBe(getReservationRepository());
        expect(getTableEventStore()).toBe(getTableEventStore());
      } finally {
        await closeDatabaseConnections();
      }
      expect(getTableEventStore()).toBeDefined();
      await closeDatabaseConnections();
    });
  });

  test('closes initialized clients and permits repeated cleanup', async () => {
    await withEnv({NODE_ENV: 'test'}, async () => {
      await closeDatabaseConnections();
      const client = getAuthPrismaClient();
      const disconnect = jest.spyOn(client, '$disconnect');
      try {
        await closeDatabaseConnections();
        expect(disconnect).toHaveBeenCalledTimes(1);
        await closeDatabaseConnections();
        expect(disconnect).toHaveBeenCalledTimes(1);
        expect(getAuthPrismaClient()).not.toBe(client);
      } finally {
        disconnect.mockRestore();
        await closeDatabaseConnections();
      }
    });
  });

  test('refuses to start in PROD without RESERVATION_DATABASE_URL', async () => {
    await withEnv({NODE_ENV: 'PROD', RESERVATION_DATABASE_URL: undefined}, async () => {
      expect(() => getReservationRepository()).toThrow('RESERVATION_DATABASE_URL must be set when NODE_ENV is PROD');
    });
  });

  test('can create and store reservations', () => {
    const database = new InMemoryReservationRepository();
    database.create(reservation);
    expect(database[0]).toBeInstanceOf(ReservationImpl);
    expect(database[0].userId).toBe(someUserId);
    expect(database[0].id).toBeDefined();
  })

  test('can find created reservations', async () => {
    const database = new InMemoryReservationRepository();
    await database.create(reservation);
    const reservations =  database.read(today);
    await expect(reservations).resolves.toHaveLength(1);
    const stored = database.pop();
    expect(stored?.userId).toBe(someUserId);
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