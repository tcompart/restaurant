import {InMemoryAuthenticationRepository, SmsRateLimits} from "./auth.repository";

const LIMITS: SmsRateLimits = {cooldownMs: 60_000, hourlyLimit: 5, windowMs: 3_600_000};
const allowed = {allowed: true};

describe("InMemoryAuthenticationRepository phone verification and two-factor data", () => {
    const now = new Date("2030-01-01T12:00:00Z");
    const later = (ms: number) => new Date(now.getTime() + ms);
    let repository: InMemoryAuthenticationRepository;
    let userId: string;

    beforeEach(async () => {
        repository = new InMemoryAuthenticationRepository();
        const user = await repository.createPendingUserWithToken(
            {name: "Example", emailEnc: "encrypted-email", emailHash: "email-hash"}, "token", later(86_400_000)
        );
        userId = user.id;
        await repository.completeRegistration("token", now, {
            phoneEnc: "encrypted-phone", phoneHash: "phone-hash", phoneHashCandidates: ["phone-hash"], passwordHash: "hash"
        });
    });

    it("stores an SMS code, enforces the resend cooldown, and verifies the phone", async () => {
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "code-1", later(600_000), now, LIMITS))
            .resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "code-2", later(600_000), later(30_000), LIMITS))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 30});
        await expect(repository.confirmPhoneVerification(userId, "wrong", now, 3)).resolves.toBeUndefined();
        await expect(repository.confirmPhoneVerification(userId, "code-1", now, 3))
            .resolves.toMatchObject({id: userId, is_phone_verified: true});
        await expect(repository.confirmPhoneVerification(userId, "code-1", now, 3)).resolves.toBeUndefined();
    });

    it("keeps the resend cooldown after the SMS code was consumed or removed", async () => {
        await repository.replaceSmsCode(userId, "PHONE_VERIFY", "code-1", later(600_000), now, LIMITS);
        await expect(repository.confirmPhoneVerification(userId, "code-1", now, 3)).resolves.toBeDefined();
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "code-2", later(600_000), later(30_000), LIMITS))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 30});

        await repository.replaceSmsCode(userId, "LOGIN_2FA", "login-1", later(600_000), now, LIMITS);
        for (let attempt = 0; attempt < 3; attempt++) {
            await repository.consumeSmsCode(userId, "LOGIN_2FA", "wrong", now, 3);
        }
        await expect(repository.replaceSmsCode(userId, "LOGIN_2FA", "login-2", later(600_000), later(59_000), LIMITS))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 1});
        await expect(repository.replaceSmsCode(userId, "LOGIN_2FA", "login-3", later(600_000), later(60_000), LIMITS))
            .resolves.toEqual(allowed);
    });

    it("applies the cooldown per purpose and limits SMS to five per hour across purposes", async () => {
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "p1", later(600_000), now, LIMITS)).resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "LOGIN_2FA", "l1", later(600_000), now, LIMITS)).resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "PASSWORD_RESET_2FA", "r1", later(600_000), now, LIMITS)).resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "PHONE_VERIFY", "p2", later(600_000), later(120_000), LIMITS)).resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "LOGIN_2FA", "l2", later(600_000), later(120_000), LIMITS)).resolves.toEqual(allowed);
        // Five SMS within the last hour: the sixth is rejected until the oldest one leaves the window.
        await expect(repository.replaceSmsCode(userId, "PASSWORD_RESET_2FA", "r2", later(600_000), later(300_000), LIMITS))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 3300});
        await expect(repository.replaceSmsCode(userId, "PASSWORD_RESET_2FA", "r3", later(600_000), later(3_600_000), LIMITS))
            .resolves.toEqual(allowed);
    });

    it("removes an SMS code after the maximum number of failed attempts", async () => {
        await repository.replaceSmsCode(userId, "PHONE_VERIFY", "code-1", later(600_000), now, LIMITS);
        for (let attempt = 0; attempt < 3; attempt++) {
            await expect(repository.consumeSmsCode(userId, "PHONE_VERIFY", "wrong", now, 3)).resolves.toBe(false);
        }
        await expect(repository.consumeSmsCode(userId, "PHONE_VERIFY", "code-1", now, 3)).resolves.toBe(false);
    });

    it("keeps SMS codes separate from challenges of the same type", async () => {
        await expect(repository.createChallenge(userId, "LOGIN_2FA", "challenge", later(300_000), now, 5)).resolves.toEqual(allowed);
        await expect(repository.replaceSmsCode(userId, "LOGIN_2FA", "sms-code", later(600_000), now, LIMITS))
            .resolves.toEqual(allowed);
        await expect(repository.isChallengeActive(userId, "LOGIN_2FA", "challenge", now, 5)).resolves.toBe(true);
        await expect(repository.consumeSmsCode(userId, "LOGIN_2FA", "sms-code", now, 3)).resolves.toBe(true);
        await expect(repository.isChallengeActive(userId, "LOGIN_2FA", "challenge", now, 5)).resolves.toBe(true);
    });

    it("limits active challenges and counts failures", async () => {
        for (let index = 0; index < 5; index++) {
            await expect(repository.createChallenge(userId, "LOGIN_2FA", `c${index}`, later(300_000), now, 5)).resolves.toEqual(allowed);
        }
        await expect(repository.createChallenge(userId, "LOGIN_2FA", "c5", later(300_000), now, 5)).resolves.toEqual({allowed: false, retryAfterSeconds: 300});
        for (let attempt = 0; attempt < 5; attempt++) {
            await repository.registerChallengeFailure("c0", 5);
        }
        await expect(repository.consumeChallenge("c0", now, 5)).resolves.toBe(false);
        await expect(repository.consumeChallenge("c1", now, 5)).resolves.toBe(true);
        await expect(repository.consumeChallenge("c1", now, 5)).resolves.toBe(false);
        await expect(repository.createChallenge(userId, "LOGIN_2FA", "c6", later(600_000), later(300_001), 5)).resolves.toEqual(allowed);
    });

    it("activates TOTP from the pending secret and consumes backup codes once", async () => {
        await expect(repository.activateTotp(userId)).resolves.toBeUndefined();
        await repository.savePendingTotpSecret(userId, "encrypted-secret");
        await expect(repository.activateTotp(userId)).resolves.toMatchObject({totpSecret: "encrypted-secret", totpPendingSecret: null});
        await repository.replaceBackupCodes(userId, ["b1", "b2"]);
        await expect(repository.countUnusedBackupCodes(userId)).resolves.toBe(2);
        await expect(repository.consumeBackupCode(userId, "b1")).resolves.toBe(true);
        await expect(repository.consumeBackupCode(userId, "b1")).resolves.toBe(false);
        await expect(repository.countUnusedBackupCodes(userId)).resolves.toBe(1);
        await repository.disableTwoFactor(userId);
        await expect(repository.findById(userId)).resolves.toMatchObject({totpSecret: null});
        await expect(repository.countUnusedBackupCodes(userId)).resolves.toBe(0);
    });

    it("finds the owner of a valid password reset token without consuming it", async () => {
        await repository.replacePasswordResetToken(userId, "reset", later(3_600_000));
        await expect(repository.findUserByPasswordResetToken("reset", now)).resolves.toMatchObject({id: userId});
        await expect(repository.findUserByPasswordResetToken("reset", later(3_600_000))).resolves.toBeUndefined();
        await expect(repository.findUserByPasswordResetToken("missing", now)).resolves.toBeUndefined();
        await expect(repository.resetPassword("reset", now, "new-hash")).resolves.toMatchObject({id: userId});
    });
    it("reports when the earliest active challenge expires", async () => {
        expect(await repository.createChallenge(userId, "PASSWORD_RESET_2FA", `limited-a-${userId}`, later(300_000), now, 2)).toEqual(allowed);
        expect(await repository.createChallenge(userId, "PASSWORD_RESET_2FA", `limited-b-${userId}`, later(600_000), now, 2)).toEqual(allowed);
        await expect(repository.createChallenge(userId, "PASSWORD_RESET_2FA", `limited-c-${userId}`, later(900_000), later(10_500), 2))
            .resolves.toEqual({allowed: false, retryAfterSeconds: 290});
    });

});
