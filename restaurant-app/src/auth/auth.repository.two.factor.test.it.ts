import {randomUUID} from "node:crypto";
import {createAuthPrismaClient} from "../prisma/client";
import {DatabaseUserRepository, SmsRateLimits} from "./auth.repository";

const LIMITS: SmsRateLimits = {cooldownMs: 60_000, hourlyLimit: 5, windowMs: 3_600_000};
const allowed = {allowed: true};

const prisma = createAuthPrismaClient();
const repository = new DatabaseUserRepository(prisma);

describe("DatabaseUserRepository phone verification and two-factor integration", () => {
    const now = new Date("2030-01-01T12:00:00Z");
    const later = (ms: number) => new Date(now.getTime() + ms);
    const key = `two-factor-${randomUUID()}`;
    let userId: string;

    beforeAll(async () => {
        const user = await repository.createPendingUserWithToken(
            {name: "Two Factor", emailEnc: `enc-${key}`, emailHash: `email-${key}`}, `token-${key}`, later(86_400_000)
        );
        userId = user.id;
        await repository.completeRegistration(`token-${key}`, now, {
            phoneEnc: `phone-enc-${key}`, phoneHash: `phone-${key}`, phoneHashCandidates: [`phone-${key}`], passwordHash: "hash"
        });
    });

    afterAll(async () => {
        try {
            await prisma.user.deleteMany({where: {id: userId}});
        } finally {
            await prisma.$disconnect();
        }
    });

    it("verifies the phone with an SMS code and enforces the resend cooldown", async () => {
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", `code-${key}`, later(600_000), now, LIMITS))
            .resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "other", later(600_000), later(30_000), LIMITS))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 30});
        await expect(repository.confirmPhoneVerification(userId, "wrong", now, 3)).resolves.toBeUndefined();
        await expect(repository.confirmPhoneVerification(userId, `code-${key}`, now, 3))
            .resolves.toMatchObject({id: userId, is_phone_verified: true});
    });

    it("keeps the SMS cooldown after consumption and enforces the hourly limit atomically", async () => {
        // The phone code was consumed by the previous test; the cooldown must still apply.
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "again", later(600_000), later(30_000), LIMITS))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 30});
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "later", later(600_000), later(60_000), LIMITS))
            .resolves.toEqual(allowed);

        const at = later(600_000);
        const purposes = ["LOGIN_2FA", "PASSWORD_RESET_2FA", "LOGIN_2FA"] as const;
        for (const [index, purpose] of purposes.entries()) {
            await expect(repository.replaceSmsCode(userId, purpose, "h" + index, later(1_200_000), new Date(at.getTime() + index * 61_000), LIMITS))
                .resolves.toEqual(allowed);
        }
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "sixth", later(1_200_000), new Date(at.getTime() + 300_000), LIMITS))
            .resolves.toMatchObject({allowed: false});

        // Concurrent requests after the window has passed: exactly one may send.
        const concurrentAt = later(3_600_000 + 600_000);
        const results = await Promise.all([0, 1, 2, 3].map(index =>
            repository.replaceSmsCode(userId, "PHONE_VERIFY", "c" + index, later(9_000_000), concurrentAt, LIMITS)));
        expect(results.filter(result => result.allowed)).toHaveLength(1);
    });

    it("stores challenges separately from SMS codes and consumes them once", async () => {
        await expect(repository.createChallenge(userId, "LOGIN_2FA", `challenge-${key}`, later(300_000), now, 5)).resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "LOGIN_2FA", `sms-${key}`, later(9_000_000), later(4_300_000), LIMITS)).resolves.toEqual(allowed);
        await expect(repository.isChallengeActive(userId, "LOGIN_2FA", `challenge-${key}`, now, 5)).resolves.toBe(true);
        await expect(repository.consumeSmsCode(userId, "LOGIN_2FA", `sms-${key}`, now, 3)).resolves.toBe(true);
        await expect(repository.consumeChallenge(`challenge-${key}`, now, 5)).resolves.toBe(true);
        await expect(repository.consumeChallenge(`challenge-${key}`, now, 5)).resolves.toBe(false);
    });

    it("activates TOTP and consumes backup codes once", async () => {
        await repository.savePendingTotpSecret(userId, "encrypted-secret");
        await expect(repository.activateTotp(userId)).resolves.toMatchObject({totpSecret: "encrypted-secret", totpPendingSecret: null});
        await repository.replaceBackupCodes(userId, [`b1-${key}`, `b2-${key}`]);
        await expect(repository.consumeBackupCode(userId, `b1-${key}`)).resolves.toBe(true);
        await expect(repository.consumeBackupCode(userId, `b1-${key}`)).resolves.toBe(false);
        await expect(repository.countUnusedBackupCodes(userId)).resolves.toBe(1);
        await repository.disableTwoFactor(userId);
        await expect(repository.findById(userId)).resolves.toMatchObject({totpSecret: null});
        await expect(repository.countUnusedBackupCodes(userId)).resolves.toBe(0);
    });
    it("reports when the earliest active challenge expires", async () => {
        expect(await repository.createChallenge(userId, "PASSWORD_RESET_2FA", `limited-a-${userId}`, later(300_000), now, 2)).toEqual(allowed);
        expect(await repository.createChallenge(userId, "PASSWORD_RESET_2FA", `limited-b-${userId}`, later(600_000), now, 2)).toEqual(allowed);
        await expect(repository.createChallenge(userId, "PASSWORD_RESET_2FA", `limited-c-${userId}`, later(900_000), later(10_500), 2))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 290});
    });

});
