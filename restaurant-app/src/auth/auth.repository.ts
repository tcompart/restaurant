import {randomUUID} from "node:crypto";
import {Prisma, PrismaClient} from "@prisma/client";
import {AccountAlreadyExistsError, LastAdminRemovalError} from "./auth.errors";
import {NewPendingUser, User, UserRole} from "./user";

export interface RegistrationDetails {
    phoneEnc: string;
    phoneHash: string;
    phoneHashCandidates: string[];
    passwordHash: string;
}

export interface AuthenticationRepository {
    createPendingUserWithToken(user: NewPendingUser, tokenHash: string, expiresAt: Date, roles?: UserRole[]): Promise<User>;
    hasValidEmailVerificationToken(tokenHash: string, now: Date): Promise<boolean>;
    findByEmailHashes(hashes: string[]): Promise<User | undefined>;
    findByPhoneHashes(hashes: string[]): Promise<User | undefined>;
    findById(id: string): Promise<User | undefined>;
    completeRegistration(tokenHash: string, now: Date, details: RegistrationDetails): Promise<User | undefined>;
    hasAdmin(): Promise<boolean>;
    promoteToAdmin(userId: string): Promise<User | undefined>;
    listVerifiedUsers(): Promise<User[]>;
    updateUserRoles(userId: string, roles: UserRole[]): Promise<User | undefined>;
    replacePasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
    resetPassword(tokenHash: string, now: Date, passwordHash: string): Promise<User | undefined>;
}

interface StoredVerificationToken {
    userId: string;
    type: "EMAIL_VERIFY" | "PASSWORD_RESET";
    expiresAt: Date;
}

export class InMemoryAuthenticationRepository implements AuthenticationRepository {
    private readonly users = new Map<string, User>();
    private readonly verificationTokens = new Map<string, StoredVerificationToken>();

    async createPendingUserWithToken(
        user: NewPendingUser,
        tokenHash: string,
        expiresAt: Date,
        roles: UserRole[] = ["USER"]
    ): Promise<User> {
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
            roles: [...roles],
            is_verified: false,
            is_email_verified: false,
            is_phone_verified: false
        };
        this.users.set(createdUser.id, createdUser);
        this.verificationTokens.set(tokenHash, {userId: createdUser.id, type: "EMAIL_VERIFY", expiresAt});
        return createdUser;
    }

    async findByEmailHashes(hashes: string[]): Promise<User | undefined> {
        const candidates = new Set(hashes);
        return [...this.users.values()].find(user => candidates.has(user.emailHash));
    }

    async hasValidEmailVerificationToken(tokenHash: string, now: Date): Promise<boolean> {
        const verification = this.verificationTokens.get(tokenHash);
        return verification?.type === "EMAIL_VERIFY" && verification.expiresAt > now;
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
        if (verification?.type !== "EMAIL_VERIFY" || verification.expiresAt <= now) {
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

    async hasAdmin(): Promise<boolean> {
        return [...this.users.values()].some(user => user.is_verified && user.roles.includes("ADMIN"));
    }

    async promoteToAdmin(userId: string): Promise<User | undefined> {
        if (await this.hasAdmin()) {
            return undefined;
        }
        const user = this.users.get(userId);
        if (!user?.is_verified) {
            return undefined;
        }
        const roles: UserRole[] = user.roles.includes("ADMIN") ? [...user.roles] : [...user.roles, "ADMIN"];
        const updated: User = {...user, roles};
        this.users.set(updated.id, updated);
        return updated;
    }

    async listVerifiedUsers(): Promise<User[]> {
        return [...this.users.values()]
            .filter(user => user.is_verified)
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    async updateUserRoles(userId: string, roles: UserRole[]): Promise<User | undefined> {
        const user = this.users.get(userId);
        if (!user?.is_verified) {
            return undefined;
        }
        const uniqueRoles = [...new Set(roles)];
        if (user.roles.includes("ADMIN") && !uniqueRoles.includes("ADMIN")) {
            const hasOtherAdmin = [...this.users.values()].some(
                other => other.id !== user.id && other.is_verified && other.roles.includes("ADMIN")
            );
            if (!hasOtherAdmin) {
                throw new LastAdminRemovalError();
            }
        }
        const updated: User = {...user, roles: uniqueRoles};
        this.users.set(updated.id, updated);
        return updated;
    }

    async replacePasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
        this.deletePasswordResetTokens(userId);
        this.verificationTokens.set(tokenHash, {userId, type: "PASSWORD_RESET", expiresAt});
    }

    async resetPassword(tokenHash: string, now: Date, passwordHash: string): Promise<User | undefined> {
        const reset = this.verificationTokens.get(tokenHash);
        if (reset?.type !== "PASSWORD_RESET" || reset.expiresAt <= now) {
            return undefined;
        }
        this.deletePasswordResetTokens(reset.userId);
        const user = this.users.get(reset.userId);
        if (!user?.is_verified) {
            return undefined;
        }
        const updated: User = {...user, passwordHash};
        this.users.set(updated.id, updated);
        return updated;
    }

    private deletePasswordResetTokens(userId: string): void {
        for (const [hash, token] of this.verificationTokens) {
            if (token.userId === userId && token.type === "PASSWORD_RESET") {
                this.verificationTokens.delete(hash);
            }
        }
    }
}

export class DatabaseUserRepository implements AuthenticationRepository {
    constructor(private readonly prisma: PrismaClient) {}

    async createPendingUserWithToken(
        user: NewPendingUser,
        tokenHash: string,
        expiresAt: Date,
        roles: UserRole[] = ["USER"]
    ): Promise<User> {
        try {
            return await this.prisma.$transaction(async transaction => {
                const createdUser = await transaction.user.create({data: {...user, roles}});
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
                if (verification?.type !== "EMAIL_VERIFY" || verification.expiresAt <= now) {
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

    async hasAdmin(): Promise<boolean> {
        const admin = await this.prisma.user.findFirst({
            where: {is_verified: true, roles: {has: "ADMIN"}},
            select: {id: true}
        });
        return admin !== null;
    }

    async promoteToAdmin(userId: string): Promise<User | undefined> {
        return this.prisma.$transaction(async transaction => {
            const existingAdmin = await transaction.user.findFirst({
                where: {is_verified: true, roles: {has: "ADMIN"}},
                select: {id: true}
            });
            if (existingAdmin) {
                return undefined;
            }
            const user = await transaction.user.findUnique({where: {id: userId}});
            if (!user?.is_verified) {
                return undefined;
            }
            const roles: UserRole[] = user.roles.includes("ADMIN") ? user.roles : [...user.roles, "ADMIN"];
            return transaction.user.update({
                where: {id: user.id},
                data: {roles}
            });
        });
    }

    async listVerifiedUsers(): Promise<User[]> {
        return this.prisma.user.findMany({
            where: {is_verified: true},
            orderBy: {name: "asc"}
        });
    }

    async updateUserRoles(userId: string, roles: UserRole[]): Promise<User | undefined> {
        const uniqueRoles = [...new Set(roles)];
        return this.prisma.$transaction(async transaction => {
            const user = await transaction.user.findUnique({where: {id: userId}});
            if (!user?.is_verified) {
                return undefined;
            }
            if (user.roles.includes("ADMIN") && !uniqueRoles.includes("ADMIN")) {
                const otherAdmin = await transaction.user.findFirst({
                    where: {id: {not: user.id}, is_verified: true, roles: {has: "ADMIN"}},
                    select: {id: true}
                });
                if (!otherAdmin) {
                    throw new LastAdminRemovalError();
                }
            }
            return transaction.user.update({
                where: {id: user.id},
                data: {roles: uniqueRoles}
            });
        });
    }

    async replacePasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
        await this.prisma.$transaction([
            this.prisma.verificationToken.deleteMany({where: {userId, type: "PASSWORD_RESET"}}),
            this.prisma.verificationToken.create({
                data: {token: tokenHash, userId, type: "PASSWORD_RESET", expiresAt}
            })
        ]);
    }

    async resetPassword(tokenHash: string, now: Date, passwordHash: string): Promise<User | undefined> {
        return this.prisma.$transaction(async transaction => {
            const reset = await transaction.verificationToken.findUnique({where: {token: tokenHash}});
            if (reset?.type !== "PASSWORD_RESET") {
                return undefined;
            }
            const consumed = await transaction.verificationToken.deleteMany({
                where: {id: reset.id, type: "PASSWORD_RESET", expiresAt: {gt: now}}
            });
            if (consumed.count !== 1) {
                return undefined;
            }
            await transaction.verificationToken.deleteMany({where: {userId: reset.userId, type: "PASSWORD_RESET"}});
            const updated = await transaction.user.updateMany({
                where: {id: reset.userId, is_verified: true},
                data: {passwordHash}
            });
            if (updated.count !== 1) {
                return undefined;
            }
            return (await transaction.user.findUnique({where: {id: reset.userId}})) ?? undefined;
        });
    }

    private rethrowDuplicateAccount(error: unknown): never {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new AccountAlreadyExistsError();
        }
        throw error;
    }
}
