export interface Zone {
    readonly id: string;
    readonly name: string;
    /** Width in centimeters. */
    readonly width: number;
    /** Depth in centimeters. */
    readonly depth: number;
    readonly isActive: boolean;
}