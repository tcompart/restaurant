export type Rotation = 0 | 90 | 180 | 270;

export const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

export function isRotation(value: unknown): value is Rotation {
    return typeof value === "number" && (ROTATIONS as readonly number[]).includes(value);
}

export interface TablePlacement {
    readonly tableId: string;
    readonly zoneId: string;
    /** X coordinate of the top-left corner of the table after rotation, in centimeters, relative to the zone. */
    readonly x: number;
    /** Y coordinate of the top-left corner of the table after rotation, in centimeters, relative to the zone. */
    readonly y: number;
    /** Rotation angle of the table in degrees (0, 90, 180 or 270). */
    readonly rotation: Rotation;
}

export interface Layout {
    readonly id: string;
    readonly name: string;
    readonly isActive: boolean;
    readonly activeFrom: Date;
    readonly activeUntil?: Date;
    /** Table placements of this layout; at most one placement per tableId. */
    readonly placements: TablePlacement[];
}

/**
 * Picks the layout that is effective at `at`: active layouts whose half-open period
 * [activeFrom, activeUntil) contains `at`. If several match, the one with the latest
 * activeFrom wins, then the highest id (deterministic tie-breaker).
 */
export function selectActiveLayout(layouts: Layout[], at: Date): Layout | undefined {
    return layouts
        .filter(layout => layout.isActive
            && layout.activeFrom.getTime() <= at.getTime()
            && (!layout.activeUntil || at.getTime() < layout.activeUntil.getTime()))
        .sort((a, b) => b.activeFrom.getTime() - a.activeFrom.getTime() || b.id.localeCompare(a.id))[0];
}
