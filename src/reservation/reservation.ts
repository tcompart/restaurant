export type ReservationTableLink = {
    tableId: string;
};

export interface Reservation {
    id?: string;
    at: Date | string;
    createdAt?: Date | string;
    email: string;
    name: string;
    quantity: number;
    tables?: ReservationTableLink[] | null;
}
