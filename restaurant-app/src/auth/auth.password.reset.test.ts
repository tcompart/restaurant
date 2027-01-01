import {randomBytes} from "node:crypto";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {AuthService, VerificationDelivery} from "./auth.service";
import {MailMessage} from "./notifier/notifier.types";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {
    InvalidAuthRequestError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordResetUnavailableError,
    VerificationDeliveryUnavailableError
} from "./auth.errors";

describe("AuthService password reset", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const codec = createSecurityCodec(createKeyRingFromEnv({
        ACTIVE_KEY_ID: "test",
        APP_MASTER_KEYS: `test:${randomBytes(32).toString("base64url")}`
    }));
    const email = "Alex@example.com";
    const oldPassword = "Old-password-123";
    let repository: InMemoryAuthenticationRepository;
    let verificationMails: MailMessage[];
    let resetMails: MailMessage[];
    let service: AuthService;

    function deliveryInto(messages: MailMessage[], pageUrl: string): () => VerificationDelivery {
        return () => ({pageUrl, notifier: {sendVerificationEmail: async message => { messages.push(message); }}});
    }

    function tokenOf(message: MailMessage | undefined): string {
        const link = message?.text.match(/http:\/\/\S+/)?.[0];
        if (!link) throw new Error("Email did not contain a link");
        const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
        if (!token) throw new Error("Link did not contain a token");
        return token;
    }

    async function verifiedUser() {
        await service.register({name: "Alex", email});
        return service.completeRegistration({
            verificationToken: tokenOf(verificationMails.at(-1)),
            phone: "+49 170 1234567",
            password: oldPassword
        });
    }

    beforeEach(() => {
        repository = new InMemoryAuthenticationRepository();
        verificationMails = [];
        resetMails = [];
        service = new AuthService(
            repository, codec, jwtSecret,
            deliveryInto(verificationMails, "http://localhost:3000/verifizierung/"),
            undefined,
            deliveryInto(resetMails, "http://localhost:3000/passwort-zuruecksetzen/")
        );
    });

    it("emails a reset link to a verified user and replaces the password with the new one", async () => {
        await verifiedUser();

        await service.requestPasswordReset({email: " alex@EXAMPLE.com "});

        expect(resetMails).toHaveLength(1);
        expect(resetMails[0]!.toEmail).toBe("alex@example.com");
        expect(resetMails[0]!.html).toContain("http://localhost:3000/passwort-zuruecksetzen/#token=");
        await service.resetPassword({resetToken: tokenOf(resetMails[0]), password: "New-password-456"});
        await expect(service.login({email, password: "New-password-456"})).resolves.toMatchObject({user: {name: "Alex"}});
        await expect(service.login({email, password: oldPassword})).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it("keeps the reset link valid for one hour", async () => {
        await verifiedUser();
        const store = jest.spyOn(repository, "replacePasswordResetToken");
        const before = Date.now();

        await service.requestPasswordReset({email});

        const expiresAt = store.mock.calls[0]![2];
        expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 60 * 60 * 1000);
        expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 60 * 60 * 1000);
    });

    it("sends nothing for unknown or unverified email addresses", async () => {
        await service.register({name: "Pending", email: "pending@example.com"});

        await service.requestPasswordReset({email: "nobody@example.com"});
        await service.requestPasswordReset({email: "pending@example.com"});

        expect(resetMails).toHaveLength(0);
    });

    it("accepts a reset link only once", async () => {
        await verifiedUser();
        await service.requestPasswordReset({email});
        const resetToken = tokenOf(resetMails[0]);

        await service.resetPassword({resetToken, password: "New-password-456"});

        await expect(service.resetPassword({resetToken, password: "Other-password-789"}))
            .rejects.toBeInstanceOf(InvalidTokenError);
        await expect(service.login({email, password: "New-password-456"})).resolves.toBeDefined();
    });

    it("invalidates earlier reset links when a new one is requested", async () => {
        await verifiedUser();
        await service.requestPasswordReset({email});
        await service.requestPasswordReset({email});

        await expect(service.resetPassword({resetToken: tokenOf(resetMails[0]), password: "New-password-456"}))
            .rejects.toBeInstanceOf(InvalidTokenError);
        await service.resetPassword({resetToken: tokenOf(resetMails[1]), password: "New-password-456"});
        await expect(service.login({email, password: "New-password-456"})).resolves.toBeDefined();
    });

    it("does not accept an email verification code as reset token", async () => {
        await service.register({name: "Alex", email});

        await expect(service.resetPassword({resetToken: tokenOf(verificationMails[0]), password: "New-password-456"}))
            .rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("hides a failed delivery so the response does not reveal the account", async () => {
        await verifiedUser();
        service = new AuthService(repository, codec, jwtSecret, undefined, undefined, () => ({
            pageUrl: "http://localhost:3000/passwort-zuruecksetzen/",
            notifier: {sendVerificationEmail: async () => { throw new Error("MailerSend unavailable"); }}
        }));
        const log = jest.spyOn(console, "error").mockImplementation(() => {});
        try {
            await expect(service.requestPasswordReset({email})).resolves.toBeUndefined();
            expect(log).toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });

    it("reports unavailable email delivery", async () => {
        service = new AuthService(repository, codec, jwtSecret);

        await expect(service.requestPasswordReset({email}))
            .rejects.toBeInstanceOf(PasswordResetUnavailableError);
    });

    it("reports unconfigured email delivery as unavailable password reset", async () => {
        service = new AuthService(repository, codec, jwtSecret, undefined, undefined, () => {
            throw new VerificationDeliveryUnavailableError();
        });

        await expect(service.requestPasswordReset({email}))
            .rejects.toBeInstanceOf(PasswordResetUnavailableError);
    });

    it.each([
        ["a missing email", {email: undefined}],
        ["a malformed email", {email: "not-an-email"}],
        ["an overlong email", {email: `${"a".repeat(250)}@example.com`}]
    ])("rejects a reset request with %s", async (_case, input) => {
        await expect(service.requestPasswordReset(input as never)).rejects.toBeInstanceOf(InvalidAuthRequestError);
    });

    it.each([
        ["a missing token", {resetToken: "", password: "New-password-456"}],
        ["an empty password", {resetToken: "token", password: ""}],
        ["an overlong password", {resetToken: "token", password: "a".repeat(129)}]
    ])("rejects a reset with %s", async (_case, input) => {
        await expect(service.resetPassword(input)).rejects.toBeInstanceOf(InvalidAuthRequestError);
    });
});
