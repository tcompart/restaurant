import {randomUUID} from "node:crypto";
import {createAuthPrismaClient} from "../prisma/client";
import {AccountAlreadyExistsError} from "./auth.errors";
import {DatabaseUserRepository, RegistrationDetails} from "./auth.repository";

const prisma = createAuthPrismaClient();
const repository = new DatabaseUserRepository(prisma);

describe("DatabaseUserRepository integration", () => {
    const prefix = `auth-repository-test-${randomUUID()}`;
    const now = new Date("2030-01-01T12:00:00Z");
    const expiresAt = new Date("2030-01-02T12:00:00Z");
    const userIds: string[] = [];
    let sequence = 0;

    async function createPending() {
        const key = `${prefix}-${sequence++}`;
        const user = await repository.createPendingUserWithToken(
            {name: "Repository Test", emailEnc: `enc-${key}`, emailHash: `email-${key}`},
            `token-${key}`,
            expiresAt
        );
        userIds.push(user.id);
        return {user, token: `token-${key}`};
    }

    function details(key: string): RegistrationDetails {
        return {
            phoneEnc: `enc-${key}`,
            phoneHash: `phone-${key}`,
            phoneHashCandidates: [`old-phone-${key}`, `phone-${key}`],
            passwordHash: `password-${key}`
        };
    }

    afterAll(async () => {
        try {
            await prisma.user.deleteMany({where: {id: {in: userIds}}});
        } finally {
            await prisma.$disconnect();
        }
    });

    it("creates and finds a pending user and atomically consumes a valid token", async () => {
        const {user, token} = await createPending();
        const registration = details(`${prefix}-first`);
        await expect(repository.findByEmailHashes(["missing", user.emailHash])).resolves.toMatchObject({id: user.id});
        await expect(repository.findByEmailHashes([])).resolves.toBeUndefined();
        await expect(repository.findByPhoneHashes([])).resolves.toBeUndefined();
        await expect(repository.findById(user.id)).resolves.toMatchObject({is_verified: false});
        await expect(repository.hasValidEmailVerificationToken(token, now)).resolves.toBe(true);
        await expect(repository.hasValidEmailVerificationToken(token, expiresAt)).resolves.toBe(false);
        await expect(repository.completeRegistration(token, expiresAt, registration)).resolves.toBeUndefined();
        await expect(repository.completeRegistration(token, now, registration)).resolves.toMatchObject({
            id: user.id, is_verified: true, is_email_verified: true, is_phone_verified: false,
            phoneHash: registration.phoneHash
        });
        await expect(repository.findByPhoneHashes([registration.phoneHash])).resolves.toMatchObject({id: user.id});
        await expect(repository.hasValidEmailVerificationToken(token, now)).resolves.toBe(false);
        await expect(repository.completeRegistration(token, now, registration)).resolves.toBeUndefined();
    });

    it("rolls back token consumption when the phone already belongs to another account", async () => {
        const first = await createPending();
        const second = await createPending();
        const registration = details(`${prefix}-duplicate`);
        await repository.completeRegistration(first.token, now, registration);

        await expect(repository.completeRegistration(second.token, now, registration))
            .rejects.toBeInstanceOf(AccountAlreadyExistsError);
        await expect(repository.hasValidEmailVerificationToken(second.token, now)).resolves.toBe(true);
        await expect(repository.findById(second.user.id)).resolves.toMatchObject({is_verified: false});
    });

    it("does not accept a token for a different purpose", async () => {
        const {user, token} = await createPending();
        await prisma.verificationToken.update({where: {token}, data: {type: "PASSWORD_RESET"}});

        await expect(repository.hasValidEmailVerificationToken(token, now)).resolves.toBe(false);
        await expect(repository.completeRegistration(token, now, details(`${prefix}-wrong-type`)))
            .resolves.toBeUndefined();
        await expect(repository.findById(user.id)).resolves.toMatchObject({is_verified: false});
    });

    it("allows only one concurrent completion of the same token", async () => {
        const {token} = await createPending();
        const registration = details(`${prefix}-concurrent`);
        const results = await Promise.all([
            repository.completeRegistration(token, now, registration),
            repository.completeRegistration(token, now, registration)
        ]);
        expect(results.filter(Boolean)).toHaveLength(1);
        await expect(repository.hasValidEmailVerificationToken(token, now)).resolves.toBe(false);
    });

    it("rejects duplicate accounts and rolls back user creation when the token is not unique", async () => {
        const {user, token} = await createPending();
        await expect(repository.createPendingUserWithToken(
            {name: user.name, emailEnc: user.emailEnc, emailHash: user.emailHash},
            `${token}-other`, expiresAt
        )).rejects.toBeInstanceOf(AccountAlreadyExistsError);

        const emailHash = `${prefix}-rolled-back`;
        await expect(repository.createPendingUserWithToken(
            {name: "Rollback", emailEnc: "encrypted", emailHash}, token, expiresAt
        )).rejects.toBeInstanceOf(AccountAlreadyExistsError);
        await expect(repository.findByEmailHashes([emailHash])).resolves.toBeUndefined();
    });
});
