import {randomBytes} from "node:crypto";
import jwt from "jsonwebtoken";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {AuthService} from "./auth.service";
import {MailMessage} from "./notifier/notifier.types";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {
    AccountAlreadyExistsError,
    InvalidAuthRequestError,
    InvalidCredentialsError,
    InvalidTokenError,
    VerificationDeliveryUnavailableError
} from "./auth.errors";

describe("AuthService", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const masterKey = randomBytes(32).toString("base64url");
    let repository: InMemoryAuthenticationRepository;
    let service: AuthService;
    let codec: ReturnType<typeof createSecurityCodec>;
    let messages: MailMessage[];

    beforeEach(() => {
        repository = new InMemoryAuthenticationRepository();
        codec = createSecurityCodec(createKeyRingFromEnv({
            ACTIVE_KEY_ID: "test",
            APP_MASTER_KEYS: `test:${masterKey}`
        }));
        messages = [];
        service = new AuthService(repository, codec, jwtSecret, () => ({
            pageUrl: "http://localhost:3000/verifizierung/",
            notifier: {sendVerificationEmail: async message => { messages.push(message); }}
        }));
    });

    const registration = {
        name: "  Alex Example ",
        email: "  Alex@example.com "
    };

    async function register(input = registration) {
        const result = await service.register(input);
        const message = messages.at(-1);
        const link = message?.text.match(/http:\/\/\S+/)?.[0];
        if (!link) throw new Error("Verification email did not contain a link");
        const verificationToken = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
        if (!verificationToken) throw new Error("Verification link did not contain a token");
        return {...result, verificationToken};
    }

    async function completeRegistration() {
        const pending = await register();
        const result = await service.completeRegistration({
            verificationToken: pending.verificationToken,
            phone: "+1 (555) 123-4567",
            password: "A-secure-test-password"
        });
        return {pending, result};
    }

    it("creates an unverified user with encrypted email and a one-time verification token", async () => {
        const result = await register();
        const storedUser = await repository.findByEmailHashes(codec.emailHashCandidates(registration.email));

        expect(result.user).toMatchObject({
            id: expect.any(String),
            name: "Alex Example",
            roles: ["USER"],
            is_verified: false
        });
        expect(result.verificationToken).toEqual(expect.any(String));
        expect(messages[0]?.toEmail).toBe("Alex@example.com");
        expect(messages[0]?.text).toContain(result.verificationToken);
        expect(messages[0]?.html).toContain("http://localhost:3000/verifizierung/#token=");
        expect(storedUser?.emailEnc).toMatch(/^v1:test:/);
        expect(storedUser?.emailHash).toBe(codec.emailHash("alex@example.com"));
        expect(storedUser?.phoneEnc).toBeNull();
        expect(storedUser?.phoneHash).toBeNull();
        expect(storedUser?.passwordHash).toBeNull();
        expect(result.user).not.toHaveProperty("emailEnc");
        expect(result.user).not.toHaveProperty("verificationTokenHash");
    });

    it("rejects duplicate email addresses", async () => {
        await service.register(registration);

        await expect(service.register({...registration, email: "alex@example.com"}))
            .rejects.toBeInstanceOf(AccountAlreadyExistsError);
    });

    it("rejects invalid registration data before persisting a user", async () => {
        await expect(service.register({...registration, name: " "}))
            .rejects.toBeInstanceOf(InvalidAuthRequestError);
        await expect(service.register({...registration, email: "invalid"}))
            .rejects.toBeInstanceOf(InvalidAuthRequestError);
        await expect(repository.findByEmailHashes(codec.emailHashCandidates(registration.email)))
            .resolves.toBeUndefined();
    });

    it.each(["user@example.com", "user@sub.example.com", "user+myself@example.com", "user.someone@example.com", "user@.example.com", ".@a.b"])(
        "accepts the existing email format %s",
        async email => {
            await expect(register({...registration, email})).resolves.toHaveProperty("verificationToken");
        }
    );

    it.each([
        "@example.com", "user@", "user@example", "user@.com", "user@example.",
        "user@@example.com", "user name@example.com", "user@example .com",
        `user@${"a".repeat(240)}`,
        `${" ".repeat(250)}a@b.c`
    ])("rejects invalid email format %s", async email => {
        await expect(service.register({...registration, email})).rejects.toBeInstanceOf(InvalidAuthRequestError);
    });

    it("requires email verification before login and issues a one-hour JWT after completion", async () => {
        const pending = await register();
        await expect(service.login({
            email: "alex@example.com",
            password: "A-secure-test-password"
        })).rejects.toBeInstanceOf(InvalidCredentialsError);

        const completed = await service.completeRegistration({
            verificationToken: pending.verificationToken,
            phone: "+1 (555) 123-4567",
            password: "A-secure-test-password"
        });
        const storedUser = await repository.findByEmailHashes(codec.emailHashCandidates(registration.email));
        const decoded = jwt.decode(completed.token);

        expect(completed.user).toEqual({id: pending.user.id, name: "Alex Example", roles: ["USER"]});
        expect(storedUser?.is_verified).toBe(true);
        expect(storedUser?.is_email_verified).toBe(true);
        expect(storedUser?.is_phone_verified).toBe(false);
        expect(storedUser?.phoneEnc).toMatch(/^v1:test:/);
        expect(storedUser?.phoneHash).toBe(codec.phoneHash("+1 (555) 123-4567"));
        expect(storedUser?.passwordHash).toMatch(/^v1:test:argon2id:/);
        expect(decoded).toMatchObject({sub: pending.user.id, roles: ["USER"]});
        if (typeof decoded === "string" || !decoded || typeof decoded.exp !== "number" || typeof decoded.iat !== "number") {
            throw new Error("Expected a JWT payload with issued and expiration times");
        }
        expect(decoded.exp - decoded.iat).toBe(60 * 60);
        await expect(service.verifyToken(completed.token)).resolves.toEqual(completed.user);
        await expect(service.login({
            email: "ALEX@example.com",
            password: "A-secure-test-password"
        })).resolves.toMatchObject({user: completed.user});
    });

    it("consumes the verification token after successful registration", async () => {
        const pending = await register();
        const completion = {
            verificationToken: pending.verificationToken,
            phone: "+1 (555) 123-4567",
            password: "A-secure-test-password"
        };
        await service.completeRegistration(completion);

        await expect(service.completeRegistration(completion)).rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("keeps a valid verification token when the chosen phone number is already in use", async () => {
        await completeRegistration();
        const secondRegistration = await register({
            name: "Jordan Example",
            email: "jordan@example.com"
        });

        await expect(service.completeRegistration({
            verificationToken: secondRegistration.verificationToken,
            phone: "+1 (555) 123-4567",
            password: "A-secure-test-password"
        })).rejects.toBeInstanceOf(AccountAlreadyExistsError);

        await expect(service.completeRegistration({
            verificationToken: secondRegistration.verificationToken,
            phone: "+1 (555) 765-4321",
            password: "A-secure-test-password"
        })).resolves.toMatchObject({user: {name: "Jordan Example"}});
    });

    it("allows only one concurrent completion of an email verification token", async () => {
        const pending = await register();
        const completion = {
            verificationToken: pending.verificationToken,
            phone: "+1 (555) 123-4567",
            password: "A-secure-test-password"
        };
        const results = await Promise.allSettled([
            service.completeRegistration(completion),
            service.completeRegistration(completion)
        ]);

        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
        const rejectedResult = results.find(result => result.status === "rejected");
        expect(rejectedResult).toMatchObject({
            status: "rejected",
            reason: expect.any(InvalidTokenError)
        });
    });

    it("rejects expired email verification tokens", async () => {
        const actionToken = codec.verifyTokenCreate();
        await repository.createPendingUserWithToken(
            {
                name: "Alex Example",
                emailEnc: codec.emailEnc("alex@example.com"),
                emailHash: codec.emailHash("alex@example.com")
            },
            actionToken.tokenHash,
            new Date(Date.now() - 1_000)
        );

        await expect(service.completeRegistration({
            verificationToken: actionToken.rawToken,
            phone: "+15551234567",
            password: "A-secure-test-password"
        })).rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("rejects incorrect credentials, invalid completion data, and invalid or expired JWTs", async () => {
        const {result} = await completeRegistration();
        await expect(service.login({email: registration.email, password: "incorrect-password"}))
            .rejects.toBeInstanceOf(InvalidCredentialsError);
        await expect(service.completeRegistration({
            verificationToken: "invalid-token",
            phone: "+15551234567",
            password: "password"
        })).rejects.toBeInstanceOf(InvalidTokenError);
        await expect(service.completeRegistration({
            verificationToken: "a".repeat(300),
            phone: "not-a-phone",
            password: "password"
        })).rejects.toBeInstanceOf(InvalidAuthRequestError);
        await expect(service.verifyToken("not-a-jwt")).rejects.toBeInstanceOf(InvalidTokenError);

        const expiredToken = jwt.sign(
            {roles: ["USER"]},
            jwtSecret,
            {
                algorithm: "HS256",
                audience: "restaurant-app-api",
                expiresIn: -1,
                issuer: "restaurant-app",
                subject: result.user.id
            }
        );
        await expect(service.verifyToken(expiredToken)).rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("does not create accounts when email delivery is unavailable", async () => {
        const productionService = new AuthService(repository, codec, jwtSecret);

        await expect(productionService.register(registration))
            .rejects.toBeInstanceOf(VerificationDeliveryUnavailableError);
        await expect(repository.findByEmailHashes(codec.emailHashCandidates(registration.email)))
            .resolves.toBeUndefined();
    });

    it("reports failed email delivery without returning a successful registration", async () => {
        service = new AuthService(repository, codec, jwtSecret, () => ({
            pageUrl: "http://localhost:3000/verifizierung/",
            notifier: {sendVerificationEmail: async () => { throw new Error("MailerSend unavailable"); }}
        }));
        const log = jest.spyOn(console, "error").mockImplementation(() => {});
        try {
            await expect(service.register(registration)).rejects.toBeInstanceOf(VerificationDeliveryUnavailableError);
            expect(log).toHaveBeenCalled();
            await expect(repository.findByEmailHashes(codec.emailHashCandidates(registration.email)))
                .resolves.toBeDefined();
        } finally {
            log.mockRestore();
        }
    });
});
