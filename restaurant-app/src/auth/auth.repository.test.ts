import {InMemoryAuthenticationRepository, RegistrationDetails} from "./auth.repository";
import {AccountAlreadyExistsError} from "./auth.errors";

describe("InMemoryAuthenticationRepository", () => {
    let repository: InMemoryAuthenticationRepository;
    const now = new Date("2030-01-01T12:00:00Z");
    const expiresAt = new Date("2030-01-02T12:00:00Z");
    const user = {name: "Example", emailEnc: "encrypted-email", emailHash: "email-hash"};
    const details: RegistrationDetails = {
        phoneEnc: "encrypted-phone",
        phoneHash: "phone-hash",
        phoneHashCandidates: ["old-phone-hash", "phone-hash"],
        passwordHash: "password-hash"
    };

    beforeEach(() => {
        repository = new InMemoryAuthenticationRepository();
    });

    it("stores a pending account and finds it by candidate hashes or id", async () => {
        const pending = await repository.createPendingUserWithToken(user, "token", expiresAt);
        expect(pending).toMatchObject({
            ...user, roles: ["USER"], is_verified: false, is_email_verified: false,
            is_phone_verified: false, phoneHash: null, passwordHash: null
        });
        await expect(repository.findByEmailHashes(["other", user.emailHash])).resolves.toEqual(pending);
        await expect(repository.findById(pending.id)).resolves.toEqual(pending);
        await expect(repository.findByPhoneHashes(["phone-hash"])).resolves.toBeUndefined();
        await expect(repository.findById("missing")).resolves.toBeUndefined();
        await expect(repository.createPendingUserWithToken(user, "other-token", expiresAt))
            .rejects.toBeInstanceOf(AccountAlreadyExistsError);
    });

    it("accepts a token only until its expiry and consumes it on completion", async () => {
        const pending = await repository.createPendingUserWithToken(user, "token", expiresAt);
        await expect(repository.hasValidEmailVerificationToken("token", now)).resolves.toBe(true);
        await expect(repository.hasValidEmailVerificationToken("token", expiresAt)).resolves.toBe(false);
        await expect(repository.completeRegistration("token", expiresAt, details)).resolves.toBeUndefined();
        await expect(repository.completeRegistration("missing", now, details)).resolves.toBeUndefined();
        await expect(repository.completeRegistration("token", now, details)).resolves.toMatchObject({
            id: pending.id, phoneHash: details.phoneHash, is_verified: true, is_email_verified: true,
            is_phone_verified: false
        });
        await expect(repository.findByPhoneHashes(["other", details.phoneHash])).resolves.toMatchObject({id: pending.id});
        await expect(repository.hasValidEmailVerificationToken("token", now)).resolves.toBe(false);
        await expect(repository.completeRegistration("token", now, details)).resolves.toBeUndefined();
    });

    it("keeps a token usable when a candidate phone hash already belongs to another user", async () => {
        await repository.createPendingUserWithToken(user, "first", expiresAt);
        await repository.completeRegistration("first", now, {...details, phoneHash: "old-phone-hash"});
        const second = await repository.createPendingUserWithToken(
            {...user, emailHash: "second-email"}, "second", expiresAt
        );
        await expect(repository.completeRegistration("second", now, details))
            .rejects.toBeInstanceOf(AccountAlreadyExistsError);
        await expect(repository.hasValidEmailVerificationToken("second", now)).resolves.toBe(true);
        await expect(repository.findById(second.id)).resolves.toMatchObject({is_verified: false});
    });

    it("replaces earlier reset tokens and consumes a valid one exactly once", async () => {
        const pending = await repository.createPendingUserWithToken(user, "token", expiresAt);
        await repository.completeRegistration("token", now, details);
        await repository.replacePasswordResetToken(pending.id, "earlier", expiresAt);
        await repository.replacePasswordResetToken(pending.id, "latest", expiresAt);

        await expect(repository.resetPassword("earlier", now, "new-hash")).resolves.toBeUndefined();
        await expect(repository.resetPassword("latest", expiresAt, "new-hash")).resolves.toBeUndefined();
        await expect(repository.hasValidEmailVerificationToken("latest", now)).resolves.toBe(false);
        await expect(repository.resetPassword("latest", now, "new-hash")).resolves.toMatchObject({passwordHash: "new-hash"});
        await expect(repository.resetPassword("latest", now, "other-hash")).resolves.toBeUndefined();
    });

    it("does not reset the password of an unverified account or with a verification token", async () => {
        const pending = await repository.createPendingUserWithToken(user, "token", expiresAt);
        await expect(repository.resetPassword("token", now, "new-hash")).resolves.toBeUndefined();
        await repository.replacePasswordResetToken(pending.id, "reset", expiresAt);

        await expect(repository.resetPassword("reset", now, "new-hash")).resolves.toBeUndefined();
        await expect(repository.findById(pending.id)).resolves.toMatchObject({passwordHash: null});
        await expect(repository.hasValidEmailVerificationToken("token", now)).resolves.toBe(true);
    });
});
