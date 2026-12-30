import {Prisma, PrismaClient} from "@prisma/client";
import {createPrismaClient} from "../prisma/client";

/** State of a projection up to an event position; a cache that can always be rebuilt from the events. */
export type ProjectionSnapshot = {
    projection: string;
    projectionVersion: number;
    position: number;
    state: unknown;
};

export interface SnapshotStore {
    findLatest(projection: string, projectionVersion: number): Promise<ProjectionSnapshot | undefined>;

    save(snapshot: ProjectionSnapshot): Promise<void>;
}

export class InMemorySnapshotStore implements SnapshotStore {
    private snapshots: ProjectionSnapshot[] = [];

    async findLatest(projection: string, projectionVersion: number): Promise<ProjectionSnapshot | undefined> {
        return this.snapshots
            .filter(snapshot => snapshot.projection === projection && snapshot.projectionVersion === projectionVersion)
            .reduce<ProjectionSnapshot | undefined>((latest, snapshot) =>
                !latest || snapshot.position > latest.position ? snapshot : latest, undefined);
    }

    async save(snapshot: ProjectionSnapshot): Promise<void> {
        const stored = {...snapshot, state: asStoredInJsonb(snapshot.state)};
        this.snapshots = [...this.snapshots.filter(existing => !isSameSnapshot(existing, snapshot)), stored];
    }
}

function asStoredInJsonb(state: unknown): unknown {
    return JSON.parse(JSON.stringify(state)); // NOSONAR typescript:S7784 – the JSON round trip is the intended behavior
}

function isSameSnapshot(left: ProjectionSnapshot, right: ProjectionSnapshot): boolean {
    return left.projection === right.projection
        && left.projectionVersion === right.projectionVersion
        && left.position === right.position;
}

export class DatabaseSnapshotStore implements SnapshotStore {
    constructor(private readonly prisma: PrismaClient = createPrismaClient()) {}

    async findLatest(projection: string, projectionVersion: number): Promise<ProjectionSnapshot | undefined> {
        const row = await this.prisma.snapshot.findFirst({
            where: {projection, projectionVersion},
            orderBy: {position: "desc"}
        });
        return row ? {projection, projectionVersion, position: row.position, state: row.state} : undefined;
    }

    async save(snapshot: ProjectionSnapshot): Promise<void> {
        const {projection, projectionVersion, position} = snapshot;
        const state = snapshot.state as Prisma.InputJsonValue;
        await this.prisma.snapshot.upsert({
            where: {projection_projectionVersion_position: {projection, projectionVersion, position}},
            create: {projection, projectionVersion, position, state},
            update: {state}
        });
    }
}
