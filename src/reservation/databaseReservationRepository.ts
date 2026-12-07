import {PrismaClient, Prisma} from '@prisma/client'
import {ReservationRepository} from "./reservationRepository";
import {Identifiable} from "./reservation.impl";
import {Reservation} from "./reservation";
import {BadRequest, UnexpectedError} from "./errorHandling";
import {randomUUID} from "node:crypto";
import {createPrismaClient} from "../prisma/client";

export class DatabaseReservationRepository implements ReservationRepository {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {}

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

    async reserveAtomically(tableIds: {tableId: string}[], at: Date, decide: (existing: Reservation[]) => Reservation | null) {
        return this.prisma.$transaction(async tx => {
            const tableIdValues = tableIds.map(t => t.tableId);
            // noinspection SqlResolve
            await tx.$queryRaw(
                Prisma.sql`SELECT id FROM "Table" WHERE id IN (${Prisma.join(tableIdValues)}) FOR UPDATE`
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
        tables?: {tableId: string}[];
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