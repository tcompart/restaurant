import {Reservation, ReservationTableLink} from "./reservation";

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