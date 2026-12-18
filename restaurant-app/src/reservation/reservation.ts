import {isValidDate} from "../validation/validator.date";
import dayjs from "dayjs";

export type ReservationTableLink = {
    tableId: string;
};

export type ReservationStatus = "PENDING" | "CONFIRMED" | "SEATED" | "COMPLETED" | "CANCELLED" | "NO_SHOW";

export interface Reservation {
    id?: string;
    at: Date | string;
    createdAt?: Date | string;
    email: string;
    name: string;
    quantity: number;
    tables?: ReservationTableLink[] | null;
    status?: ReservationStatus;
}

export type StoredReservation = Reservation & {
    id: string;
    status: ReservationStatus;
};

export class Identifiable {
    id: string;

    constructor(id: string) {
        this.id = id;
    }
}

export class ReservationImpl extends Identifiable implements Reservation {
    at: Date;
    readonly createdAt: Date;
    email: string;
    name: string;
    quantity: number;
    tables: ReservationTableLink[] | null
    status: ReservationStatus = "PENDING";

    constructor(at: Date | string, email: string, name: string | null, quantity: number, tables: ReservationTableLink[] | null = null) {
        super(crypto.randomUUID());
        if (!at || !isValidDate(at)) {
            throw new Error(`${at} is not a valid date`);
        }
        if (!email || email === '') {
            throw new Error("email needs to be defined.");
        }
        if (Number.isNaN(quantity) || quantity < 1) {
            throw new Error("please give at least one person for the reservation");
        }
        const date = new Date(at)
        this.createdAt = dayjs().toDate();
        this.at = date;
        this.email = email;
        this.name = name ?? "";
        this.quantity = quantity;
        this.tables = tables;
    }
}

export class ReservationDTO implements Reservation {
    private readonly _id: string;
    private readonly _at!: string;
    private readonly _createdAt!: string;
    private readonly _email!: string;
    private readonly _name!: string;
    private readonly _quantity!: number;
    private _tables!: ReservationTableLink[] | null;

    constructor(at: string, email: string, name: string, quantity: number, tables: ReservationTableLink[] | null = null, id?: string) {
        this._id = id ?? crypto.randomUUID();
        this._at = at;
        this._createdAt = new Date().toISOString();
        this._email = email;
        this._name = name;
        this._quantity = quantity;
        this._tables = tables;
    }

    toString(): string {
        return `ReservationDTO for ${this._name} is at ${this._at} for ${this._quantity} people.`;
    }

    get at(): string {
        return this._at;
    }

    get email(): string {
        return this._email;
    }

    get name(): string {
        return this._name;
    }

    get quantity(): number {
        return this._quantity;
    }

    get tables(): ReservationTableLink[] | null {
        return this._tables;
    }

    set tables(tables: ReservationTableLink[] | null) {
        this._tables = tables;
    }
}