import {Seating} from "../reservation/seating";
import {Reservation} from "../reservation/reservation";


export type TableSetupStatus = "UNKNOWN" | "SET_UP" | "STORED" | "BROKEN" | "MISSING" | "ORDERED";

const SETUP_STATUSES: ReadonlySet<string> = new Set<TableSetupStatus>(["UNKNOWN", "SET_UP", "STORED", "BROKEN", "MISSING", "ORDERED"]);

export function isTableSetupStatus(value: unknown): value is TableSetupStatus {
    return typeof value === "string" && SETUP_STATUSES.has(value);
}

export type TableDimensions = { width: number; depth: number; height: number };

export function defaultTableDimensions(shape: string): TableDimensions {
    switch (shape) {
        case "round": return {width: 100, depth: 100, height: 75};
        case "rectangle": return {width: 120, depth: 80, height: 75};
        default: return {width: 80, depth: 80, height: 75};
    }
}

export type TableDtoProps = {
    minCapacity?: number;
    maxCapacity?: number;
    name?: string;
    communityTable?: boolean;
    shape?: string;
    isActive?: boolean;
    setupStatus?: TableSetupStatus;
    id?: string;
    reservations?: Reservation[];
    width?: number;
    depth?: number;
    height?: number;
};

/**
 * A table represents a physical table in the restaurant.
 * It has a number of seats and can be either a community table or a standard table.
 *
 * The table follows the immutable pattern, meaning that once a table is created, it cannot be changed.
 * Instead, when a reservation is made, a new table instance is created with the updated number of seats.
 *
 * The table can determine if it can fit a given seating (reservation) based on the number of seats and whether it is a community table.
 */
export default interface Table {
    fits(seating: Seating): boolean;
    id: string;
    minCapacity: number;
    maxCapacity: number;
    name: string;
    shape: string;
    readonly width: number;
    readonly depth: number;
    readonly height: number;
    isCommunityTable: boolean;
    isActive: boolean;
    setupStatus: TableSetupStatus;
}

export class TableEntity implements Table {
    constructor(minCapacity: number, maxCapacity: number, name: string, isCommunityTable: boolean, shape: string, isActive: boolean, setupStatus: TableSetupStatus) {
        this.id = crypto.randomUUID();
        this.minCapacity = minCapacity;
        this.maxCapacity = maxCapacity;
        this.name = name;
        this.isCommunityTable = isCommunityTable;
        this.shape = shape;
        const dimensions = defaultTableDimensions(shape);
        this.width = dimensions.width;
        this.depth = dimensions.depth;
        this.height = dimensions.height;
        this.isActive = isActive;
        this.setupStatus = setupStatus;
    }

    id: string;
    isActive = true;
    isCommunityTable = false;
    maxCapacity = 1;
    minCapacity = 1;
    name = "Standard";
    setupStatus: TableSetupStatus = "UNKNOWN";
    shape = "unspecified";
    readonly width: number;
    readonly depth: number;
    readonly height: number;

    fits(seating: Seating): boolean {
        return this.minCapacity <= seating.quantity && this.maxCapacity >= seating.quantity;
    }
}

export class TableDto implements Table {
    private readonly _id: string;
    private readonly _minCapacity: number;
    private readonly _maxCapacity: number;
    private readonly _name: string;
    private readonly _shape: string;
    private readonly _width: number;
    private readonly _depth: number;
    private readonly _height: number;
    private readonly _communityTable: boolean;
    private readonly _isActive: boolean;
    private readonly _setupStatus: TableSetupStatus;
    private readonly _reservations: Reservation[];

    constructur() {
        this.constructor({})
    }

    constructor(props: TableDtoProps = {}) {
        this._id = props.id ?? crypto.randomUUID();
        this._minCapacity = props.minCapacity ?? 1;
        this._maxCapacity = props.maxCapacity ?? this._minCapacity;
        this._name = props.name ?? "Standard";
        this._shape = props.shape ?? "unspecified";
        const dimensions = defaultTableDimensions(this._shape);
        this._width = props.width ?? dimensions.width;
        this._depth = props.depth ?? dimensions.depth;
        this._height = props.height ?? dimensions.height;
        this._communityTable = props.communityTable ?? false;
        this._isActive = props.isActive ?? true;
        this._setupStatus = props.setupStatus ?? "UNKNOWN";
        this._reservations = props.reservations ?? [];
    }

    fits(seating: Seating): boolean {
        return this._minCapacity <= seating.quantity && this._maxCapacity >= seating.quantity;
    }

    get id(): string {
        return this._id;
    }

    get maxCapacity(): number {
        return this._maxCapacity;
    }

    get minCapacity(): number {
        return this._minCapacity;
    }

    get name(): string {
        return this._name;
    }

    get shape(): string {
        return this._shape;
    }

    get width(): number { return this._width; }
    get depth(): number { return this._depth; }
    get height(): number { return this._height; }

    get isCommunityTable(): boolean {
        return this._communityTable;
    }

    get isActive(): boolean {
        return this._isActive;
    }

    get setupStatus(): TableSetupStatus {
        return this._setupStatus;
    }

    /** Keeps the public API representation identical to the former TableEntity. */
    toJSON() {
        return {
            id: this.id,
            isActive: this.isActive,
            isCommunityTable: this.isCommunityTable,
            maxCapacity: this.maxCapacity,
            minCapacity: this.minCapacity,
            name: this.name,
            setupStatus: this.setupStatus,
            shape: this.shape,
            width: this.width,
            depth: this.depth,
            height: this.height
        };
    }
}