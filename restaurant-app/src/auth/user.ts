export type UserRole = "USER" | "STAFF" | "ADMIN";

export interface User {
    id: string;
    name: string;
    emailEnc: string;
    emailHash: string;
    phoneEnc: string | null;
    phoneHash: string | null;
    passwordHash: string | null;
    roles: UserRole[];
    is_verified: boolean;
    is_email_verified: boolean;
    is_phone_verified: boolean;
    totpSecret: string | null;
    totpPendingSecret: string | null;
}

export type NewPendingUser = Pick<User, "name" | "emailEnc" | "emailHash">;

export type AuthenticatedUser = Pick<User, "id" | "name" | "roles">;

export type PendingUser = Pick<User, "id" | "name" | "roles" | "is_verified">;

export interface ManagedUser {
    id: string;
    name: string;
    email: string;
    roles: UserRole[];
}