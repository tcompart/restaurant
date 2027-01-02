import {createHmac, randomBytes} from "node:crypto";
import jwt from "jsonwebtoken";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {AuthService, TwoFactorChallenge} from "./auth.service";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {
    AccountAlreadyExistsError,
    InvalidAuthRequestError,
    InvalidCredentialsError,
    InvalidTokenError,
    SmsDeliveryUnavailableError,
    TooManyRequestsError
} from "./auth.errors";

describe("AuthService phone verification and two-factor authentication", () => {
    const jwtSecret = randomBytes(32).toString("base64url");
    const masterKey = randomBytes(32).toString("base64url");
    const password = "A-secure-test-password";
    let repository: InMemoryAuthenticationRepository;
    let service: AuthService;
    let codec: ReturnType<typeof createSecurityCodec>;
    let mails: string[];
    let sms: {to: string; text: string}[];

    beforeEach(() => {
        jest.useFakeTimers({now: new Date("2030-01-01T12:00:00Z")});
        repository = new InMemoryAuthenticationRepository();
        codec = createSecurityCodec(createKeyRingFromEnv({ACTIVE_KEY_ID: "test", APP_MASTER_KEYS: `test:${masterKey}`}));
        mails = [];
        sms = [];
        service = createService(() => ({sendSms: async (to, text) => { sms.push({to, text}); }}));
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    function createService(notifier?: () => {sendSms(to: string, text: string): Promise<void>}): AuthService {
        return new AuthService(repository, codec, jwtSecret, () => ({
            pageUrl: "http://localhost:3000/verifizierung/",
            notifier: {sendVerificationEmail: async message => { mails.push(message.text); }}
        }), undefined, () => ({
            pageUrl: "http://localhost:3000/passwort-zuruecksetzen/",
            notifier: {sendVerificationEmail: async message => { mails.push(message.text); }}
        }), notifier);
    }

    function lastMailToken(): string {
        const link = mails.at(-1)?.match(/http:\/\/\S+/)?.[0];
        if (!link) throw new Error("No link in email");
        const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
        if (!token) throw new Error("No token in link");
        return token;
    }

    function lastSmsCode(): string {
        const code = sms.at(-1)?.text.match(/\d{6}/)?.[0];
        if (!code) throw new Error("No code in SMS");
        return code;
    }

    async function createUser(email = "alex@example.com", phone = "0170 1234567"): Promise<string> {
        await service.register({name: "Alex", email});
        const result = await service.completeRegistration({verificationToken: lastMailToken(), phone, password});
        return result.user.id;
    }

    async function verifyPhone(userId: string): Promise<string[]> {
        await service.requestPhoneVerification(userId);
        const result = await service.confirmPhoneVerification(userId, lastSmsCode());
        return result.backupCodes ?? [];
    }

    function challengeOf(result: unknown): TwoFactorChallenge {
        return result as TwoFactorChallenge;
    }

    it("treats national and international forms of the same phone number as duplicates", async () => {
        await createUser();
        await service.register({name: "Sam", email: "sam@example.com"});
        await expect(service.completeRegistration({
            verificationToken: lastMailToken(), phone: "+49 170 1234567", password
        })).rejects.toBeInstanceOf(AccountAlreadyExistsError);
    });

    it("rejects invalid phone numbers when registration is completed", async () => {
        await service.register({name: "Alex", email: "alex@example.com"});
        await expect(service.completeRegistration({
            verificationToken: lastMailToken(), phone: "+15551234567", password
        })).rejects.toBeInstanceOf(InvalidAuthRequestError);
    });

    it("sends a verification code to the normalized phone number and verifies it", async () => {
        const userId = await createUser();
        await service.requestPhoneVerification(userId);
        expect(sms).toHaveLength(1);
        expect(sms[0]!.to).toBe("+491701234567");
        expect(sms[0]!.text).toMatch(/^Dein Bestätigungscode: \d{6}$/);

        const result = await service.confirmPhoneVerification(userId, lastSmsCode());
        expect(result.user.id).toBe(userId);
        expect(result.backupCodes).toHaveLength(10);
        expect((await repository.findById(userId))?.is_phone_verified).toBe(true);
        expect(await repository.countUnusedBackupCodes(userId)).toBe(10);
    });

    it("does not send another code when the phone is already verified", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        await service.requestPhoneVerification(userId);
        expect(sms).toHaveLength(1);
    });

    it("reports unavailable SMS delivery when no notifier is configured or sending fails", async () => {
        const userId = await createUser();
        await expect(createService().requestPhoneVerification(userId)).rejects.toBeInstanceOf(SmsDeliveryUnavailableError);
        const failing = createService(() => ({sendSms: async () => { throw new Error("down"); }}));
        jest.spyOn(console, "error").mockImplementation(() => undefined);
        await expect(failing.requestPhoneVerification(userId)).rejects.toBeInstanceOf(SmsDeliveryUnavailableError);
    });

    it("limits resending to once per minute", async () => {
        const userId = await createUser();
        await service.requestPhoneVerification(userId);
        jest.advanceTimersByTime(30_000);
        await expect(service.requestPhoneVerification(userId)).rejects.toBeInstanceOf(TooManyRequestsError);
        jest.advanceTimersByTime(31_000);
        await service.requestPhoneVerification(userId);
        expect(sms).toHaveLength(2);
    });

    it("keeps the SMS cooldown after the code was consumed or removed by failed attempts", async () => {
        const userId = await createUser();
        await service.requestPhoneVerification(userId);
        const wrong = lastSmsCode() === "000000" ? "000001" : "000000";
        for (let attempt = 0; attempt < 3; attempt++) {
            await expect(service.confirmPhoneVerification(userId, wrong)).rejects.toBeInstanceOf(InvalidTokenError);
        }
        jest.advanceTimersByTime(30_000);
        await expect(service.requestPhoneVerification(userId)).rejects.toMatchObject({statusCode: 429, retryAfterSeconds: 30});
        expect(sms).toHaveLength(1);

        jest.advanceTimersByTime(30_000);
        await service.requestPhoneVerification(userId);
        await service.confirmPhoneVerification(userId, lastSmsCode());
        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        await service.requestLoginSmsCode(challenge.challengeToken);
        await service.completeLoginTwoFactor({challengeToken: challenge.challengeToken, code: lastSmsCode()});
        const next = challengeOf(await service.login({email: "alex@example.com", password}));
        jest.advanceTimersByTime(20_000);
        await expect(service.requestLoginSmsCode(next.challengeToken)).rejects.toMatchObject({statusCode: 429, retryAfterSeconds: 40});
        expect(sms).toHaveLength(3);
    });

    it("limits a user to five SMS per hour across all purposes", async () => {
        const userId = await createUser();
        await service.requestPhoneVerification(userId);
        for (let index = 0; index < 4; index++) {
            jest.advanceTimersByTime(61_000);
            await service.requestPhoneVerification(userId);
        }
        expect(sms).toHaveLength(5);
        jest.advanceTimersByTime(61_000);
        await expect(service.requestPhoneVerification(userId)).rejects.toMatchObject({statusCode: 429});
        expect(sms).toHaveLength(5);
        // The first SMS leaves the rolling hour 60 minutes after it was sent.
        jest.advanceTimersByTime(60 * 60_000 - 5 * 61_000);
        await service.requestPhoneVerification(userId);
        expect(sms).toHaveLength(6);
    });

    it("rejects wrong, malformed, and expired codes", async () => {
        const userId = await createUser();
        await service.requestPhoneVerification(userId);
        await expect(service.confirmPhoneVerification(userId, "12")).rejects.toBeInstanceOf(InvalidTokenError);
        const wrong = lastSmsCode() === "000000" ? "000001" : "000000";
        await expect(service.confirmPhoneVerification(userId, wrong)).rejects.toBeInstanceOf(InvalidTokenError);
        jest.advanceTimersByTime(10 * 60_000 + 1);
        await expect(service.confirmPhoneVerification(userId, lastSmsCode())).rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("discards the code after three wrong attempts", async () => {
        const userId = await createUser();
        await service.requestPhoneVerification(userId);
        const correct = lastSmsCode();
        const wrong = correct === "000000" ? "000001" : "000000";
        for (let attempt = 0; attempt < 3; attempt++) {
            await expect(service.confirmPhoneVerification(userId, wrong)).rejects.toBeInstanceOf(InvalidTokenError);
        }
        await expect(service.confirmPhoneVerification(userId, correct)).rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("does not require a second factor while the phone is unverified and no TOTP is set", async () => {
        await createUser();
        const result = await service.login({email: "alex@example.com", password});
        expect(result).toHaveProperty("token");
    });

    it("requires the SMS code by default after phone verification and issues the login token afterwards", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        expect(challenge.twoFactorRequired).toBe(true);
        expect(challenge.methods).toEqual(["sms", "backup"]);
        expect(challenge).not.toHaveProperty("token");
        await expect(service.verifyToken(challenge.challengeToken)).rejects.toBeInstanceOf(InvalidTokenError);

        await service.requestLoginSmsCode(challenge.challengeToken);
        expect(sms.at(-1)!.text).toMatch(/^Dein Anmeldecode: \d{6}$/);
        const login = await service.completeLoginTwoFactor({challengeToken: challenge.challengeToken, code: lastSmsCode()});
        expect(login.user.id).toBe(userId);
        await expect(service.verifyToken(login.token)).resolves.toMatchObject({id: userId});
        await expect(service.completeLoginTwoFactor({challengeToken: challenge.challengeToken, code: lastSmsCode()}))
            .rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("rejects a wrong second factor and invalidates the challenge after five failures", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        await service.requestLoginSmsCode(challenge.challengeToken);
        const wrong = lastSmsCode() === "000000" ? "000001" : "000000";
        for (let attempt = 0; attempt < 5; attempt++) {
            await expect(service.completeLoginTwoFactor({challengeToken: challenge.challengeToken, code: wrong}))
                .rejects.toBeInstanceOf(InvalidCredentialsError);
        }
        await expect(service.completeLoginTwoFactor({challengeToken: challenge.challengeToken, code: lastSmsCode()}))
            .rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("rejects expired challenges and challenges of another purpose", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        await service.requestPasswordReset({email: "alex@example.com"});
        const reset = await service.resetPassword({resetToken: lastMailToken(), password: "New-password-456"});
        await expect(service.requestLoginSmsCode(challengeOf(reset).challengeToken)).rejects.toBeInstanceOf(InvalidTokenError);
        jest.advanceTimersByTime(5 * 60_000 + 1000);
        await expect(service.requestLoginSmsCode(challenge.challengeToken)).rejects.toBeInstanceOf(InvalidTokenError);
    });

    it("accepts a backup code only once", async () => {
        const userId = await createUser();
        const backupCodes = await verifyPhone(userId);
        const first = challengeOf(await service.login({email: "alex@example.com", password}));
        const login = await service.completeLoginTwoFactor({
            challengeToken: first.challengeToken, method: "backup", code: backupCodes[0]!
        });
        expect(login.token).toEqual(expect.any(String));
        const second = challengeOf(await service.login({email: "alex@example.com", password}));
        await expect(service.completeLoginTwoFactor({
            challengeToken: second.challengeToken, method: "backup", code: backupCodes[0]!
        })).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it("enables TOTP after setup confirmation and accepts TOTP codes", async () => {
        const userId = await createUser();
        const setup = await service.startTotpSetup(userId);
        expect(setup.otpauthUri).toContain("otpauth://totp/");
        await expect(service.confirmTotpSetup(userId, "000000")).rejects.toBeInstanceOf(InvalidCredentialsError);
        const code = totpFor(setup.secret);
        const confirmed = await service.confirmTotpSetup(userId, code);
        expect(confirmed.backupCodes).toHaveLength(10);
        await expect(service.startTotpSetup(userId)).rejects.toBeInstanceOf(InvalidAuthRequestError);

        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        expect(challenge.methods).toEqual(["totp", "backup"]);
        const login = await service.completeLoginTwoFactor({
            challengeToken: challenge.challengeToken, method: "totp", code: totpFor(setup.secret)
        });
        expect(login.user.id).toBe(userId);
    });

    it("lists SMS before TOTP and uses TOTP only when explicitly requested", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        const {secret} = await service.startTotpSetup(userId);
        await service.confirmTotpSetup(userId, totpFor(secret));
        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        expect(challenge.methods).toEqual(["sms", "totp", "backup"]);
        const login = await service.completeLoginTwoFactor({
            challengeToken: challenge.challengeToken, method: "totp", code: totpFor(secret)
        });
        expect(login.token).toEqual(expect.any(String));
    });

    it("requires password and a current factor to disable TOTP or regenerate backup codes", async () => {
        const userId = await createUser();
        const backupCodes = await verifyPhone(userId);
        await expect(service.regenerateBackupCodes(userId, {password: "wrong", code: backupCodes[1]!}))
            .rejects.toBeInstanceOf(InvalidCredentialsError);
        const regenerated = await service.regenerateBackupCodes(userId, {password, method: "backup", code: backupCodes[1]!});
        expect(regenerated.backupCodes).toHaveLength(10);
        expect(regenerated.backupCodes).not.toContain(backupCodes[1]);

        const {secret} = await service.startTotpSetup(userId);
        await service.confirmTotpSetup(userId, totpFor(secret));
        await service.disableTwoFactor(userId, {password, method: "totp", code: totpFor(secret)});
        expect((await repository.findById(userId))?.totpSecret).toBeNull();
        const status = await service.getTwoFactorStatus(userId);
        expect(status).toMatchObject({phoneVerified: true, totpEnabled: false, smsEnabled: true, twoFactorEnabled: true});
    });

    it("requires the second factor for password reset without consuming the reset link", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        await service.requestPasswordReset({email: "alex@example.com"});
        const resetToken = lastMailToken();
        const challenge = challengeOf(await service.resetPassword({resetToken, password: "New-password-456"}));
        expect(challenge.twoFactorRequired).toBe(true);
        await expect(service.login({email: "alex@example.com", password})).resolves.toHaveProperty("twoFactorRequired");

        await expect(service.resetPasswordWithTwoFactor({
            challengeToken: challenge.challengeToken, resetToken: "other-token", password: "New-password-456", code: "123456"
        })).rejects.toBeInstanceOf(InvalidTokenError);

        await service.requestPasswordResetSmsCode(challenge.challengeToken, resetToken);
        await service.resetPasswordWithTwoFactor({
            challengeToken: challenge.challengeToken, resetToken, password: "New-password-456", code: lastSmsCode()
        });
        await expect(service.resetPasswordWithTwoFactor({
            challengeToken: challenge.challengeToken, resetToken, password: "Another-password-789", code: lastSmsCode()
        })).rejects.toBeInstanceOf(InvalidTokenError);
        const login = challengeOf(await service.login({email: "alex@example.com", password: "New-password-456"}));
        expect(login.twoFactorRequired).toBe(true);
        expect(userId).toEqual(expect.any(String));
    });

    it("signs challenge tokens with a separate audience", async () => {
        const userId = await createUser();
        await verifyPhone(userId);
        const challenge = challengeOf(await service.login({email: "alex@example.com", password}));
        const decoded = jwt.decode(challenge.challengeToken) as jwt.JwtPayload;
        expect(decoded.aud).toBe("restaurant-app-2fa");
    });
});

function totpFor(base32Secret: string): string {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0;
    let value = 0;
    const bytes: number[] = [];
    for (const character of base32Secret.replace(/=+$/, "")) {
        value = (value << 5) | alphabet.indexOf(character);
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((value >>> bits) & 0xff);
        }
    }

    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
    const hmac = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
    // noinspection DuplicatedCode - the following code is duplicated in security.ts for production purposes
    const offset = hmac.at(-1)! & 0x0f;
    const binary = ((hmac[offset]! & 0x7f) << 24) | ((hmac[offset + 1]! & 0xff) << 16) |
        ((hmac[offset + 2]! & 0xff) << 8) | (hmac[offset + 3]! & 0xff);
    return String(binary % 1_000_000).padStart(6, "0");
}
