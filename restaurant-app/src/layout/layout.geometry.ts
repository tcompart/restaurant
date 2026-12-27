import {Rotation, TablePlacement} from "./layout";
import {BadRequest} from "../error/errorHandling";

export type TableFootprint = {
    tableId: string;
    zoneId: string;
    x: number;
    y: number;
    width: number;
    depth: number;
};

export type TableSize = { width: number; depth: number };
export type ZoneSize = { width: number; depth: number };

export type PlacementChangeInput = {
    tableId: string;
    placement: { zoneId: string; x: number; y: number; rotation: number } | null;
};

export function effectiveSize(table: TableSize, rotation: Rotation): TableSize {
    return rotation === 90 || rotation === 270
        ? {width: table.depth, depth: table.width}
        : {width: table.width, depth: table.depth};
}

export function resultingPlacements(current: TablePlacement[], changes: PlacementChangeInput[]): TablePlacement[] {
    const result = new Map(current.map(placement => [placement.tableId, placement]));
    for (const change of changes) {
        if (change.placement === null) {
            result.delete(change.tableId);
        } else {
            result.set(change.tableId, {
                tableId: change.tableId,
                ...change.placement,
                rotation: change.placement.rotation as Rotation
            });
        }
    }
    return [...result.values()];
}

export function overlaps(a: TableFootprint, b: TableFootprint): boolean {
    return a.x < b.x + b.width && b.x < a.x + a.width
        && a.y < b.y + b.depth && b.y < a.y + a.depth;
}

export function assertPlacementsFit(
    placements: TablePlacement[],
    tables: Map<string, TableSize>,
    zones: Map<string, ZoneSize>
): void {
    const footprints = placements.map(placement => footprintOf(placement, tables));
    footprints.forEach(footprint => assertInsideZone(footprint, zones));
    groupByZone(footprints).forEach(assertNoOverlapInZone);
}

function footprintOf(placement: TablePlacement, tables: Map<string, TableSize>): TableFootprint {
    const table = tables.get(placement.tableId);
    if (!table) {
        throw new BadRequest(`Table ${placement.tableId} not found`, "400");
    }
    return {
        tableId: placement.tableId,
        zoneId: placement.zoneId,
        x: placement.x,
        y: placement.y,
        ...effectiveSize(table, placement.rotation)
    };
}

function assertInsideZone(footprint: TableFootprint, zones: Map<string, ZoneSize>): void {
    const zone = zones.get(footprint.zoneId);
    if (!zone) {
        throw new BadRequest(`Zone ${footprint.zoneId} not found`, "400");
    }
    const fits = footprint.x >= 0 && footprint.y >= 0
        && footprint.x + footprint.width <= zone.width
        && footprint.y + footprint.depth <= zone.depth;
    if (!fits) {
        throw new BadRequest(
            `Table ${footprint.tableId} does not fit inside zone ${footprint.zoneId}`, "400"
        );
    }
}

function assertNoOverlapInZone(footprints: TableFootprint[]): void {
    for (let i = 0; i < footprints.length; i++) {
        for (let j = i + 1; j < footprints.length; j++) {
            if (overlaps(footprints[i], footprints[j])) {
                throw new BadRequest(
                    `Table ${footprints[i].tableId} overlaps table ${footprints[j].tableId} in zone ${footprints[i].zoneId}`,
                    "400"
                );
            }
        }
    }
}

function groupByZone(footprints: TableFootprint[]): TableFootprint[][] {
    const groups = new Map<string, TableFootprint[]>();
    for (const footprint of footprints) {
        groups.set(footprint.zoneId, [...(groups.get(footprint.zoneId) ?? []), footprint]);
    }
    return [...groups.values()];
}
