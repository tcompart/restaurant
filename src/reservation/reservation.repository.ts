import {Identifiable, Reservation, ReservationDTO, ReservationImpl} from "./reservation";
import crypto, {randomUUID} from "node:crypto";
import {BadRequest, UnexpectedError} from "../error/errorHandling";
import {Prisma, PrismaClient} from "@prisma/client";
import {createPrismaClient} from "../prisma/client";

export interface ReservationRepository {
    create(reservation: Reservation): Promise<Identifiable>

    reserveAtomically(tableIds: {tableId: string}[], at: Date, decide: (existing: Reservation[]) => Reservation | null): Promise<boolean>;

    read(at: Date): Promise<Reservation[]>;

    // Both endpoints are inclusive; filters reservation start times.
    read(min: Date, max: Date): Promise<Reservation[]>;

    delete(id: string): Promise<Identifiable | null>;
}

export class InMemoryReservationRepository extends Array<ReservationImpl> implements ReservationRepository {
    create(reservation: Reservation): Promise<Identifiable> {
        const reservationImpl = new ReservationImpl(String(reservation.at), reservation.email, reservation.name, reservation.quantity, reservation.tables ?? null);
        reservationImpl.id = crypto.randomUUID();
        this.push(reservationImpl);
        return Promise.resolve(reservationImpl);
    }

    async read(at: Date, max?: Date): Promise<Reservation[]> {
        if (max) {
            if (at.getTime() > max.getTime()) {
                throw new BadRequest("Start date is after end date.", "400");
            }
            return this.filter(r => r.at >= at && r.at <= max);
        }
        return this.filter(r => new Date(r.at).toDateString() === at.toDateString());
    }

    getById(id: string): Reservation | null {
        const reservation = this.find(r => r.id === id);
        return reservation || null;
    }

    removeElementWithId = (value: string): Identifiable | null => {
        for (let i = 0; i < this.length; i++) {
            if (this[i].id === value) {
                return this.splice(i, 1)[0];
            }
        }
        throw new Error("Nothing found");
    }

    delete(id: string): Promise<Identifiable | null> {
        return Promise.resolve(this.removeElementWithId(id));
    }

    reserveAtomically(tableIds: {
        tableId: string
    }[], at: Date, decide: (existing: Reservation[]) => (Reservation | null)): Promise<boolean> {
        const existing = this.filter(
            r => r.tables && r.tables.some(t => tableIds.map(t => t.tableId).includes(t.tableId)) && r.at.getTime() === at.getTime()
        ).map(r => new ReservationDTO(r.at.toISOString(), r.email, r.name, r.quantity, r.tables));
        const reservation = decide(existing);
        if (!reservation) return Promise.resolve(false);
        const saved = new ReservationImpl(
            reservation.at,
            reservation.email,
            reservation.name,
            reservation.quantity,
            tableIds.map(tableId => ({tableId: tableId.tableId}))
        );
        if (reservation.id) {
            saved.id = reservation.id;
        }
        this.push(saved);
        return Promise.resolve(true);
    }

}

export class DatabaseReservationRepository implements ReservationRepository {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {
    }

    async disconnect(): Promise<void> {
        await this.prisma.$disconnect();
    }

    async create(reservation: Reservation): Promise<Identifiable> {
        const tableCreates = (reservation.tables ?? []).map(t => ({tableId: t.tableId}));
        const created = await this.prisma.reservation.create({
            data: {
                id: reservation.id ?? randomUUID(),
                at: new Date(reservation.at),
                name: reservation.name,
                email: reservation.email,
                quantity: reservation.quantity,
                ...(tableCreates.length > 0 ? {tables: {create: tableCreates}} : {}),
            }
        });
        return new Promise<Identifiable>((resolve, reject) => {
            if (created) {
                resolve(created);
            } else {
                reject(new Error("Creation was not successful."))
            }
        });
    }

    async reserveAtomically(tableIds: {
        tableId: string
    }[], at: Date, decide: (existing: Reservation[]) => Reservation | null) {
        return this.prisma.$transaction(async tx => {
            const tableIdValues = tableIds.map(t => t.tableId);
            // noinspection SqlResolve
            await tx.$queryRaw(
                Prisma.sql`SELECT id
                           FROM "Table"
                           WHERE id IN (${Prisma.join(tableIdValues)}) FOR UPDATE`
            );

            const existing = (await tx.reservation.findMany({
                where: {at, tables: {some: {tableId: {in: tableIdValues}}}},
                include: {tables: true},
            })).map(this.toReservationWithTableLinks);

            const reservation = decide(existing);
            if (!reservation) return false;

            await tx.reservation.create({
                data: {
                    id: reservation.id ? reservation.id : randomUUID(),
                    at: reservation.at,
                    name: reservation.name,
                    email: reservation.email,
                    quantity: reservation.quantity,
                    createdAt: new Date(),
                    tables: {create: tableIds.map(tableId => ({tableId: tableId.tableId}))},
                },
            });
            return true;
        });
    }

    async read(at: Date, max?: Date): Promise<Reservation[]> {
        if (max && at.getTime() > max.getTime()) {
            throw new BadRequest("Start date is after end date.", "400");
        }
        const start = new Date(at);
        const end = new Date(max ?? at);
        if (max === undefined) {
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
        }
        return (await this.prisma.reservation.findMany({
            where: {
                at: {
                    lte: end,
                    gte: start
                }
            },
            include: {tables: true},
        })).map(this.toReservationWithTableLinks)
    }

    async deleteAll(): Promise<number | null> {
        try {
            const result = await this.prisma.reservation.deleteMany();
            return result.count;
        } catch (e) {
            throw new UnexpectedError("Record to delete does not exist.", e as Error);
        }
    }

    async delete(id: string): Promise<Identifiable | null> {
        try {
            return await this.prisma.reservation.delete({
                where: {
                    id: id
                }
            });
        } catch (e) {
            throw new UnexpectedError("Record to delete does not exist.", e as Error);
        }
    }

    private toReservationWithTableLinks(row: {
        id: string;
        at: Date;
        createdAt: Date;
        email: string;
        name: string;
        quantity: number;
        tables?: { tableId: string }[];
    }): Reservation {
        return {
            id: row.id,
            at: row.at,
            createdAt: row.createdAt,
            email: row.email,
            name: row.name,
            quantity: row.quantity,
            tables: row.tables?.map(table => ({tableId: table.tableId})) ?? [],
        };
    }
}