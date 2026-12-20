import {randomUUID} from "node:crypto";
import {Prisma, PrismaClient} from "@prisma/client";
import {AccountAlreadyExistsError} from "./auth.errors";
import {NewPendingUser, User} from "./user";

export interface RegistrationDetails {
    phoneEnc: string;
    phoneHash: string;
    phoneHashCandidates: string[];
    passwordHash: string;
}

export interface AuthenticationRepository {
    createPendingUserWithToken(user: NewPendingUser, tokenHash: string, expiresAt: Date): Promise<User>;
    hasValidEmailVerificationToken(tokenHash: string, now: Date): Promise<boolean>;
    findByEmailHashes(hashes: string[]): Promise<User | undefined>;
    findByPhoneHashes(hashes: string[]): Promise<User | undefined>;
    findById(id: string): Promise<User | undefined>;
    completeRegistration(tokenHash: string, now: Date, details: RegistrationDetails): Promise<User | undefined>;
}

interface StoredVerificationToken {
    userId: string;
    expiresAt: Date;
}

export class InMemoryAuthenticationRepository implements AuthenticationRepository {
    private readonly users = new Map<string, User>();
    private readonly verificationTokens = new Map<string, StoredVerificationToken>();

    async createPendingUserWithToken(user: NewPendingUser, tokenHash: string, expiresAt: Date): Promise<User> {
        const duplicateEmail = [...this.users.values()].some(existing => existing.emailHash === user.emailHash);
        if (duplicateEmail) {
            throw new AccountAlreadyExistsError();
        }

        const createdUser: User = {
            id: randomUUID(),
            ...user,
            phoneEnc: null,
            phoneHash: null,
            passwordHash: null,
            roles: ["USER"],
            is_verified: false,
            is_email_verified: false,
            is_phone_verified: false
        };
        this.users.set(createdUser.id, createdUser);
        this.verificationTokens.set(tokenHash, {userId: createdUser.id, expiresAt});
        return createdUser;
    }

    async findByEmailHashes(hashes: string[]): Promise<User | undefined> {
        const candidates = new Set(hashes);
        return [...this.users.values()].find(user => candidates.has(user.emailHash));
    }

    async hasValidEmailVerificationToken(tokenHash: string, now: Date): Promise<boolean> {
        const verification = this.verificationTokens.get(tokenHash);
        return verification !== undefined && verification.expiresAt > now;
    }

    async findByPhoneHashes(hashes: string[]): Promise<User | undefined> {
        const candidates = new Set(hashes);
        return [...this.users.values()].find(user => user.phoneHash !== null && candidates.has(user.phoneHash));
    }

    async findById(id: string): Promise<User | undefined> {
        return this.users.get(id);
    }

    async completeRegistration(
        tokenHash: string,
        now: Date,
        details: RegistrationDetails
    ): Promise<User | undefined> {
        const verification = this.verificationTokens.get(tokenHash);
        if (!verification || verification.expiresAt <= now) {
            return undefined;
        }

        const phoneHashCandidates = new Set(details.phoneHashCandidates);
        const duplicatePhone = [...this.users.values()].some(user =>
            user.id !== verification.userId &&
            user.phoneHash !== null &&
            phoneHashCandidates.has(user.phoneHash)
        );
        if (duplicatePhone) {
            throw new AccountAlreadyExistsError();
        }

        const user = this.users.get(verification.userId);
        if (!user || user.is_verified) {
            return undefined;
        }
        const verifiedUser: User = {
            ...user,
            ...details,
            is_verified: true,
            is_email_verified: true
        };
        this.users.set(verifiedUser.id, verifiedUser);
        this.verificationTokens.delete(tokenHash);
        return verifiedUser;
    }
}

export class DatabaseUserRepository implements AuthenticationRepository {
    constructor(private readonly prisma: PrismaClient) {}

    async createPendingUserWithToken(
        user: NewPendingUser,
        tokenHash: string,
        expiresAt: Date
    ): Promise<User> {
        try {
            return await this.prisma.$transaction(async transaction => {
                const createdUser = await transaction.user.create({data: {...user, roles: ["USER"]}});
                await transaction.verificationToken.create({
                    data: {
                        token: tokenHash,
                        userId: createdUser.id,
                        type: "EMAIL_VERIFY",
                        expiresAt
                    }
                });
                return createdUser;
            });
        } catch (error) {
            this.rethrowDuplicateAccount(error);
        }
    }

    async findByEmailHashes(hashes: string[]): Promise<User | undefined> {
        if (hashes.length === 0) return undefined;
        return (await this.prisma.user.findFirst({where: {emailHash: {in: hashes}}})) ?? undefined;
    }

    async hasValidEmailVerificationToken(tokenHash: string, now: Date): Promise<boolean> {
        const verification = await this.prisma.verificationToken.findUnique({
            where: {token: tokenHash},
            select: {type: true, expiresAt: true}
        });
        return verification?.type === "EMAIL_VERIFY" && verification.expiresAt > now;
    }

    async findByPhoneHashes(hashes: string[]): Promise<User | undefined> {
        if (hashes.length === 0) return undefined;
        return (await this.prisma.user.findFirst({where: {phoneHash: {in: hashes}}})) ?? undefined;
    }

    async findById(id: string): Promise<User | undefined> {
        return (await this.prisma.user.findUnique({where: {id}})) ?? undefined;
    }

    async completeRegistration(
        tokenHash: string,
        now: Date,
        details: RegistrationDetails
    ): Promise<User | undefined> {
        try {
            return await this.prisma.$transaction(async transaction => {
                const verification = await transaction.verificationToken.findUnique({
                    where: {token: tokenHash}
                });
                if (!verification || verification.type !== "EMAIL_VERIFY" || verification.expiresAt <= now) {
                    return undefined;
                }

                const user = await transaction.user.findUnique({where: {id: verification.userId}});
                if (!user || user.is_verified) return undefined;
                const consumed = await transaction.verificationToken.deleteMany({
                    where: {
                        id: verification.id,
                        type: "EMAIL_VERIFY",
                        expiresAt: {gt: now}
                    }
                });
                if (consumed.count !== 1) return undefined;

                const existingPhone = await transaction.user.findFirst({
                    where: {phoneHash: {in: details.phoneHashCandidates}, id: {not: user.id}}
                });
                if (existingPhone) throw new AccountAlreadyExistsError();

                const updated = await transaction.user.updateMany({
                    where: {id: user.id, is_verified: false},
                    data: {
                        phoneEnc: details.phoneEnc,
                        phoneHash: details.phoneHash,
                        passwordHash: details.passwordHash,
                        is_verified: true,
                        is_email_verified: true
                    }
                });
                if (updated.count !== 1) return undefined;
                await transaction.verificationToken.deleteMany({
                    where: {userId: user.id, type: "EMAIL_VERIFY"}
                });
                return (await transaction.user.findUnique({where: {id: user.id}})) ?? undefined;
            });
        } catch (error) {
            this.rethrowDuplicateAccount(error);
        }
    }

    private rethrowDuplicateAccount(error: unknown): never {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new AccountAlreadyExistsError();
        }
        throw error;
    }
}
