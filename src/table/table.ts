import {Seating} from "../reservation/seating";


export type TableSetupStatus = "UNKNOWN" | "SET_UP" | "STORED" | "BROKEN" | "MISSING" | "ORDERED";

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
    reserve(seating: Seating): Table;
    minCapacity: number;
    maxCapacity: number;
    name: string;
    shape: string;
    isCommunityTable: boolean;
    isActive: boolean;
    setupStatus: TableSetupStatus;
}

function reserveTable(table: Table, seating: Seating): Table {
    if (!table.fits(seating)) {
        throw new Error("Table cannot fit the seating.");
    }
    return new TableDto(
        table.minCapacity,
        table.isCommunityTable ? table.maxCapacity - seating.quantity : 0,
        table.name,
        table.isCommunityTable,
        table.shape,
        table.isActive,
        table.setupStatus
    );
}

export class TableEntity implements Table {
    constructor(minCapacity: number, maxCapacity: number, name: string, isCommunityTable: boolean, shape: string, isActive: boolean, setupStatus: TableSetupStatus) {
        this.id = crypto.randomUUID();
        this.minCapacity = minCapacity;
        this.maxCapacity = maxCapacity;
        this.name = name;
        this.isCommunityTable = isCommunityTable;
        this.shape = shape;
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

    fits(seating: Seating): boolean {
        return this.minCapacity <= seating.quantity && this.maxCapacity >= seating.quantity;
    }

    reserve(seating: Seating): Table {
        return reserveTable(this, seating);
    }
}

export class TableDto implements Table {
    private readonly _minCapacity: number;
    private _maxCapacity: number;
    private readonly _name: string;
    private readonly _shape: string;
    private readonly _communityTable: boolean;
    private readonly _isActive: boolean;
    private readonly _setupStatus: TableSetupStatus;

    constructor(minCapacity?: number, maxCapacity?: number, name?: string, communityTable?: boolean, shape?: string, isActive?: boolean, setupStatus?: TableSetupStatus) {
        this._minCapacity = minCapacity ?? 1;
        this._maxCapacity = maxCapacity ?? this._minCapacity;
        this._name = name ?? "Standard";
        this._shape = shape ?? "unspecified";
        this._communityTable = communityTable ?? false;
        this._isActive = isActive ?? true;
        this._setupStatus = setupStatus ?? "UNKNOWN";
    }

    fits(seating: Seating): boolean {
        return this._minCapacity <= seating.quantity && this._maxCapacity >= seating.quantity;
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

    get isCommunityTable(): boolean {
        return this._communityTable;
    }

    get isActive(): boolean {
        return this._isActive;
    }

    get setupStatus(): TableSetupStatus {
        return this._setupStatus;
    }

    reserve(seating: Seating): Table {
        return reserveTable(this, seating);
    }

    setMaxCapacity(number: number) {
        this._maxCapacity = number;
    }
}

export const DEFAULT_TABLE = new TableDto(1, 8, "Standard", false, "unspecified", true, "UNKNOWN");
