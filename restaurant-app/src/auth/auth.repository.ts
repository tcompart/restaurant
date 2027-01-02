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
    listVerifiedUsers(): Promise<User[]>;


    completeRegistration(tokenHash: string, now: Date, details: RegistrationDetails): Promise<User | undefined>;

    hasAdmin(): Promise<boolean>;
    promoteToAdmin(userId: string): Promise<User | undefined>;

    updateUserRoles(userId: string, roles: UserRole[]): Promise<User | undefined>;
    replacePasswordResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
    resetPassword(tokenHash: string, now: Date, passwordHash: string): Promise<User | undefined>;
    findUserByPasswordResetToken(tokenHash: string, now: Date): Promise<User | undefined>;

    disableTwoFactor(userId: string): Promise<void>;
    replaceSmsCode(userId: string, type: SmsCodeType, codeHash: string, expiresAt: Date, now: Date, limits: SmsRateLimits): Promise<SmsSendDecision>;
    consumeSmsCode(userId: string, type: SmsCodeType, codeHash: string, now: Date, maxAttempts: number): Promise<boolean>;
    confirmPhoneVerification(userId: string, codeHash: string, now: Date, maxAttempts: number): Promise<User | undefined>;
    activateTotp(userId: string): Promise<User | undefined>;
    savePendingTotpSecret(userId: string, encryptedSecret: string): Promise<void>;

    replaceBackupCodes(userId: string, codeHashes: string[]): Promise<void>;
    consumeBackupCode(userId: string, codeHash: string): Promise<boolean>;
    countUnusedBackupCodes(userId: string): Promise<number>;

    createChallenge(userId: string, type: ChallengeType, tokenHash: string, expiresAt: Date, now: Date, maxActive: number): Promise<ChallengeDecision>;
    isChallengeActive(userId: string, type: ChallengeType, tokenHash: string, now: Date, maxAttempts: number): Promise<boolean>;
    registerChallengeFailure(tokenHash: string, maxAttempts: number): Promise<void>;
    consumeChallenge(tokenHash: string, now: Date, maxAttempts: number): Promise<boolean>;
}

export type SmsCodeType = "PHONE_VERIFY" | "LOGIN_2FA" | "PASSWORD_RESET_2FA";

export interface SmsRateLimits {
    cooldownMs: number;
    hourlyLimit: number;
    windowMs: number;
}

export type SmsSendDecision = {allowed: true} | {allowed: false; retryAfterSeconds: number};

interface SmsSendRecord {
    userId: string;
    purpose: SmsCodeType;
    sentAt: Date;
}

function retryAfterCooldownMs(
    sends: SmsSendRecord[],
    purpose: SmsCodeType,
    nowMs: number,
    cooldownMs: number
): number {
    const lastSendAtMs = sends
        .filter(send => send.purpose === purpose)
        .reduce<number | undefined>((latest, send) => {
            const sentAtMs = send.sentAt.getTime();
            return latest === undefined ? sentAtMs : Math.max(latest, sentAtMs);
        }, undefined);

    return lastSendAtMs === undefined ? 0 : Math.max(0, lastSendAtMs + cooldownMs - nowMs);
}

function retryAfterHourlyLimitMs(sends: SmsSendRecord[], nowMs: number, limits: SmsRateLimits): number {
    const sendTimesInWindow = sends
        .filter(send => send.sentAt.getTime() > nowMs - limits.windowMs)
        .map(send => send.sentAt.getTime())
        .sort((first, second) => first - second);

    if (sendTimesInWindow.length < limits.hourlyLimit) {
        return 0;
    }

    const lastSendToWaitFor = sendTimesInWindow[sendTimesInWindow.length - limits.hourlyLimit]!;
    return Math.max(0, lastSendToWaitFor + limits.windowMs - nowMs);
}

function decideSmsSend(
    sends: SmsSendRecord[],
    userId: string,
    purpose: SmsCodeType,
    now: Date,
    limits: SmsRateLimits
): SmsSendDecision {
    const userSends = sends.filter(send => send.userId === userId);
    const nowMs = now.getTime();
    const retryMs = Math.max(
        retryAfterCooldownMs(userSends, purpose, nowMs, limits.cooldownMs),
        retryAfterHourlyLimitMs(userSends, nowMs, limits)
    );

    if (retryMs === 0) {
        return {allowed: true};
    }
    return {allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000))};
}

export type ChallengeDecision = {allowed: true} | {allowed: false; retryAfterSeconds: number};

function challengeLimitDecision(expirations: Date[], now: Date, maxActive: number): ChallengeDecision {
    const sorted = expirations.map(expiration => expiration.getTime()).sort((a, b) => a - b);
    const blocking = sorted[sorted.length - maxActive]!;
    return {allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((blocking - now.getTime()) / 1000))};
}

export type ChallengeType = "LOGIN_2FA" | "PASSWORD_RESET_2FA";
type StoredTokenType = "EMAIL_VERIFY" | "PASSWORD_RESET" | SmsCodeType;

const CHALLENGE_PREFIX = "challenge:";

function challengeKey(tokenHash: string): string {
    return CHALLENGE_PREFIX + tokenHash;
}

function isChallengeKey(key: string): boolean {
    return key.startsWith(CHALLENGE_PREFIX);
}

interface StoredVerificationToken {
    userId: string;
    type: StoredTokenType;
    expiresAt: Date;
    createdAt: Date;
    attempts: number;
}

interface StoredBackupCode {
    userId: string;
    codeHash: string;
    used: boolean;
}

export class InMemoryAuthenticationRepository implements AuthenticationRepository {
    private readonly users = new Map<string, User>();
    private readonly verificationTokens = new Map<string, StoredVerificationToken>();
    private backupCodes: StoredBackupCode[] = [];
    private readonly smsSends: SmsSendRecord[] = [];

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
            is_phone_verified: false,
            totpSecret: null,
            totpPendingSecret: null
        };
        this.users.set(createdUser.id, createdUser);
        this.verificationTokens.set(tokenHash, {
            userId: createdUser.id, type: "EMAIL_VERIFY", expiresAt, createdAt: new Date(), attempts: 0
        });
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
        this.verificationTokens.set(tokenHash, {userId, type: "PASSWORD_RESET", expiresAt, createdAt: new Date(), attempts: 0});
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

    async findUserByPasswordResetToken(tokenHash: string, now: Date): Promise<User | undefined> {
        const reset = this.verificationTokens.get(tokenHash);
        if (reset?.type !== "PASSWORD_RESET" || reset.expiresAt <= now) {
            return undefined;
        }
        const user = this.users.get(reset.userId);
        return user?.is_verified ? user : undefined;
    }

    private findSmsCode(userId: string, type: SmsCodeType): [string, StoredVerificationToken] | undefined {
        return [...this.verificationTokens.entries()]
            .find(([hash, token]) => !isChallengeKey(hash) && token.userId === userId && token.type === type);
    }

    private deleteTokens(userId: string, type: StoredTokenType): void {
        for (const [hash, token] of this.verificationTokens) {
            if (!isChallengeKey(hash) && token.userId === userId && token.type === type) {
                this.verificationTokens.delete(hash);
            }
        }
    }

    async replaceSmsCode(
        userId: string,
        type: SmsCodeType,
        codeHash: string,
        expiresAt: Date,
        now: Date,
        limits: SmsRateLimits
    ): Promise<SmsSendDecision> {
        const decision = decideSmsSend(this.smsSends, userId, type, now, limits);
        if (!decision.allowed) {
            return decision;
        }
        this.smsSends.push({userId, purpose: type, sentAt: now});
        this.deleteTokens(userId, type);
        this.verificationTokens.set(codeHash, {userId, type, expiresAt, createdAt: now, attempts: 0});
        return {allowed: true};
    }

    async consumeSmsCode(
        userId: string,
        type: SmsCodeType,
        codeHash: string,
        now: Date,
        maxAttempts: number
    ): Promise<boolean> {
        const existing = this.findSmsCode(userId, type);
        if (!existing) {
            return false;
        }
        const [hash, token] = existing;
        if (token.expiresAt <= now || token.attempts >= maxAttempts) {
            this.verificationTokens.delete(hash);
            return false;
        }
        if (hash !== codeHash) {
            token.attempts += 1;
            if (token.attempts >= maxAttempts) {
                this.verificationTokens.delete(hash);
            }
            return false;
        }
        this.verificationTokens.delete(hash);
        return true;
    }

    async confirmPhoneVerification(
        userId: string,
        codeHash: string,
        now: Date,
        maxAttempts: number
    ): Promise<User | undefined> {
        const user = this.users.get(userId);
        if (!user?.is_verified || !(await this.consumeSmsCode(userId, "PHONE_VERIFY", codeHash, now, maxAttempts))) {
            return undefined;
        }
        const updated: User = {...user, is_phone_verified: true};
        this.users.set(userId, updated);
        return updated;
    }

    async savePendingTotpSecret(userId: string, encryptedSecret: string): Promise<void> {
        const user = this.users.get(userId);
        if (user) {
            this.users.set(userId, {...user, totpPendingSecret: encryptedSecret});
        }
    }

    async activateTotp(userId: string): Promise<User | undefined> {
        const user = this.users.get(userId);
        if (!user?.totpPendingSecret) {
            return undefined;
        }
        const updated: User = {
            ...user,
            totpSecret: user.totpPendingSecret,
            totpPendingSecret: null
        };
        this.users.set(userId, updated);
        return updated;
    }


    async disableTwoFactor(userId: string): Promise<void> {
        const user = this.users.get(userId);
        if (user) {
            this.users.set(userId, {
                ...user,
                totpSecret: null,
                totpPendingSecret: null
            });
        }
        this.backupCodes = this.backupCodes.filter(code => code.userId !== userId);
        this.deleteTokens(userId, "LOGIN_2FA");
        this.deleteTokens(userId, "PASSWORD_RESET_2FA");
    }

    async replaceBackupCodes(userId: string, codeHashes: string[]): Promise<void> {
        this.backupCodes = this.backupCodes.filter(code => code.userId !== userId);
        for (const codeHash of codeHashes) {
            this.backupCodes.push({userId, codeHash, used: false});
        }
    }

    async consumeBackupCode(userId: string, codeHash: string): Promise<boolean> {
        const code = this.backupCodes.find(entry => entry.userId === userId && entry.codeHash === codeHash && !entry.used);
        if (!code) {
            return false;
        }
        code.used = true;
        return true;
    }

    async countUnusedBackupCodes(userId: string): Promise<number> {
        return this.backupCodes.filter(code => code.userId === userId && !code.used).length;
    }

    async createChallenge(
        userId: string,
        type: ChallengeType,
        tokenHash: string,
        expiresAt: Date,
        now: Date,
        maxActive: number
    ): Promise<ChallengeDecision> {
        for (const [hash, token] of this.verificationTokens) {
            if (isChallengeKey(hash) && token.userId === userId && token.type === type && token.expiresAt <= now) {
                this.verificationTokens.delete(hash);
            }
        }
        const active = [...this.verificationTokens.entries()]
            .filter(([hash, token]) => isChallengeKey(hash) && token.userId === userId && token.type === type);
        if (active.length >= maxActive) {
            return challengeLimitDecision(active.map(([, token]) => token.expiresAt), now, maxActive);
        }
        this.verificationTokens.set(challengeKey(tokenHash), {userId, type, expiresAt, createdAt: now, attempts: 0});
        return {allowed: true};
    }

    private activeChallenge(tokenHash: string, now: Date, maxAttempts: number): StoredVerificationToken | undefined {
        const token = this.verificationTokens.get(challengeKey(tokenHash));
        if (!token || (token.type !== "LOGIN_2FA" && token.type !== "PASSWORD_RESET_2FA")) {
            return undefined;
        }
        return token.expiresAt > now && token.attempts < maxAttempts ? token : undefined;
    }

    async isChallengeActive(userId: string, type: ChallengeType, tokenHash: string, now: Date, maxAttempts: number): Promise<boolean> {
        const token = this.activeChallenge(tokenHash, now, maxAttempts);
        return token?.userId === userId && token.type === type;
    }

    async registerChallengeFailure(tokenHash: string, maxAttempts: number): Promise<void> {
        const token = this.verificationTokens.get(challengeKey(tokenHash));
        if (!token) {
            return;
        }
        token.attempts += 1;
        if (token.attempts >= maxAttempts) {
            this.verificationTokens.delete(challengeKey(tokenHash));
        }
    }

    async consumeChallenge(tokenHash: string, now: Date, maxAttempts: number): Promise<boolean> {
        if (!this.activeChallenge(tokenHash, now, maxAttempts)) {
            return false;
        }
        this.verificationTokens.delete(challengeKey(tokenHash));
        return true;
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


    async findUserByPasswordResetToken(tokenHash: string, now: Date): Promise<User | undefined> {
        const reset = await this.prisma.verificationToken.findUnique({where: {token: tokenHash}});
        if (reset?.type !== "PASSWORD_RESET" || reset.expiresAt <= now) {
            return undefined;
        }
        const user = await this.prisma.user.findUnique({where: {id: reset.userId}});
        return user?.is_verified ? user : undefined;
    }

    async replaceSmsCode(
        userId: string,
        type: SmsCodeType,
        codeHash: string,
        expiresAt: Date,
        now: Date,
        limits: SmsRateLimits
    ): Promise<SmsSendDecision> {
        return this.prisma.$transaction(async transaction => {
            // Serialize SMS requests of the same user so concurrent requests cannot both pass the limits.
            await transaction.$queryRaw(Prisma.sql`SELECT "id" FROM "auth"."User" WHERE "id" = ${userId} FOR UPDATE`);
            const sends = await transaction.smsSend.findMany({
                where: {userId, sentAt: {gt: new Date(now.getTime() - Math.max(limits.windowMs, limits.cooldownMs))}},
                select: {userId: true, purpose: true, sentAt: true}
            });
            const decision = decideSmsSend(
                sends.filter(send => send.purpose === "PHONE_VERIFY" || send.purpose === "LOGIN_2FA" || send.purpose === "PASSWORD_RESET_2FA")
                    .map(send => ({userId: send.userId, purpose: send.purpose as SmsCodeType, sentAt: send.sentAt})),
                userId, type, now, limits
            );
            if (!decision.allowed) {
                return decision;
            }
            await transaction.smsSend.create({data: {userId, purpose: type, sentAt: now}});
            await transaction.verificationToken.deleteMany({
                where: {userId, type, NOT: {token: {startsWith: CHALLENGE_PREFIX}}}
            });
            await transaction.verificationToken.create({data: {token: codeHash, userId, type, expiresAt, createdAt: now}});
            return {allowed: true};
        });
    }

    async consumeSmsCode(
        userId: string,
        type: SmsCodeType,
        codeHash: string,
        now: Date,
        maxAttempts: number
    ): Promise<boolean> {
        return this.prisma.$transaction(async transaction => {
            const existing = await transaction.verificationToken.findFirst({
                where: {userId, type, NOT: {token: {startsWith: CHALLENGE_PREFIX}}}
            });
            if (!existing) {
                return false;
            }
            if (existing.expiresAt <= now || existing.attempts >= maxAttempts) {
                await transaction.verificationToken.deleteMany({where: {id: existing.id}});
                return false;
            }
            if (existing.token !== codeHash) {
                const updated = await transaction.verificationToken.update({
                    where: {id: existing.id},
                    data: {attempts: {increment: 1}}
                });
                if (updated.attempts >= maxAttempts) {
                    await transaction.verificationToken.deleteMany({where: {id: existing.id}});
                }
                return false;
            }
            const consumed = await transaction.verificationToken.deleteMany({
                where: {id: existing.id, expiresAt: {gt: now}}
            });
            return consumed.count === 1;
        });
    }

    async confirmPhoneVerification(
        userId: string,
        codeHash: string,
        now: Date,
        maxAttempts: number
    ): Promise<User | undefined> {
        if (!(await this.consumeSmsCode(userId, "PHONE_VERIFY", codeHash, now, maxAttempts))) {
            return undefined;
        }
        const updated = await this.prisma.user.updateMany({
            where: {id: userId, is_verified: true},
            data: {is_phone_verified: true}
        });
        if (updated.count !== 1) {
            return undefined;
        }
        return (await this.prisma.user.findUnique({where: {id: userId}})) ?? undefined;
    }

    async savePendingTotpSecret(userId: string, encryptedSecret: string): Promise<void> {
        await this.prisma.user.updateMany({where: {id: userId}, data: {totpPendingSecret: encryptedSecret}});
    }

    async activateTotp(userId: string): Promise<User | undefined> {
        return this.prisma.$transaction(async transaction => {
            const user = await transaction.user.findUnique({where: {id: userId}});
            if (!user?.totpPendingSecret) {
                return undefined;
            }
            const updated = await transaction.user.updateMany({
                where: {id: userId, totpPendingSecret: user.totpPendingSecret},
                data: {totpSecret: user.totpPendingSecret, totpPendingSecret: null}
            });
            if (updated.count !== 1) {
                return undefined;
            }
            return (await transaction.user.findUnique({where: {id: userId}})) ?? undefined;
        });
    }


    async disableTwoFactor(userId: string): Promise<void> {
        await this.prisma.$transaction([
            this.prisma.user.updateMany({
                where: {id: userId},
                data: {totpSecret: null, totpPendingSecret: null}
            }),
            this.prisma.authBackupCode.deleteMany({where: {userId}}),
            this.prisma.verificationToken.deleteMany({where: {userId, type: {in: ["LOGIN_2FA", "PASSWORD_RESET_2FA"]}}})
        ]);
    }

    async replaceBackupCodes(userId: string, codeHashes: string[]): Promise<void> {
        await this.prisma.$transaction([
            this.prisma.authBackupCode.deleteMany({where: {userId}}),
            this.prisma.authBackupCode.createMany({data: codeHashes.map(code_hash => ({userId, code_hash}))})
        ]);
    }

    async consumeBackupCode(userId: string, codeHash: string): Promise<boolean> {
        const consumed = await this.prisma.authBackupCode.updateMany({
            where: {userId, code_hash: codeHash, used: false},
            data: {used: true}
        });
        return consumed.count === 1;
    }

    async countUnusedBackupCodes(userId: string): Promise<number> {
        return this.prisma.authBackupCode.count({where: {userId, used: false}});
    }

    async createChallenge(
        userId: string,
        type: ChallengeType,
        tokenHash: string,
        expiresAt: Date,
        now: Date,
        maxActive: number
    ): Promise<ChallengeDecision> {
        return this.prisma.$transaction(async transaction => {
            const challengeRows = {userId, type, token: {startsWith: CHALLENGE_PREFIX}};
            await transaction.verificationToken.deleteMany({where: {...challengeRows, expiresAt: {lte: now}}});
            const active = await transaction.verificationToken.findMany({
                where: challengeRows,
                select: {expiresAt: true}
            });
            if (active.length >= maxActive) {
                return challengeLimitDecision(active.map(challenge => challenge.expiresAt), now, maxActive);
            }
            await transaction.verificationToken.create({
                data: {token: challengeKey(tokenHash), userId, type, expiresAt, createdAt: now}
            });
            return {allowed: true};
        });
    }

    async isChallengeActive(
        userId: string,
        type: ChallengeType,
        tokenHash: string,
        now: Date,
        maxAttempts: number
    ): Promise<boolean> {
        const challenge = await this.prisma.verificationToken.findUnique({where: {token: challengeKey(tokenHash)}});
        return challenge?.userId === userId && challenge.type === type &&
            challenge.expiresAt > now && challenge.attempts < maxAttempts;
    }

    async registerChallengeFailure(tokenHash: string, maxAttempts: number): Promise<void> {
        await this.prisma.$transaction(async transaction => {
            const updated = await transaction.verificationToken.updateMany({
                where: {token: challengeKey(tokenHash)},
                data: {attempts: {increment: 1}}
            });
            if (updated.count === 1) {
                await transaction.verificationToken.deleteMany({
                    where: {token: challengeKey(tokenHash), attempts: {gte: maxAttempts}}
                });
            }
        });
    }

    async consumeChallenge(tokenHash: string, now: Date, maxAttempts: number): Promise<boolean> {
        const consumed = await this.prisma.verificationToken.deleteMany({
            where: {
                token: challengeKey(tokenHash),
                type: {in: ["LOGIN_2FA", "PASSWORD_RESET_2FA"]},
                expiresAt: {gt: now},
                attempts: {lt: maxAttempts}
            }
        });
        return consumed.count === 1;
    }

    private rethrowDuplicateAccount(error: unknown): never {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            throw new AccountAlreadyExistsError();
        }
        throw error;
    }
}
