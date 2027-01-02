import {randomInt, randomUUID} from "node:crypto";
import jwt, {JwtPayload} from "jsonwebtoken";
import {AuthenticationRepository, ChallengeType} from "./auth.repository";
import {
    AccountAlreadyExistsError,
    AdminSetupUnavailableError,
    InvalidAuthRequestError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordResetUnavailableError,
    SmsDeliveryUnavailableError,
    TooManyRequestsError,
    UserNotFoundError,
    VerificationDeliveryUnavailableError
} from "./auth.errors";
import {AdminSetupStore} from "./admin.setup";
import {SecurityCodec} from "./encryption/security";
import {AuthenticatedUser, ManagedUser, NewPendingUser, PendingUser, User, UserRole} from "./user";
import {EmailNotifier, SmsNotifier} from "./notifier/notifier.types";
import {normalizePhoneNumber} from "./phone";

const TOKEN_LIFETIME_SECONDS = 60 * 60;
const EMAIL_VERIFICATION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_LIFETIME_MS = 60 * 60 * 1000;
const PHONE_CODE_LIFETIME_MS = 10 * 60 * 1000;
const PHONE_CODE_RESEND_COOLDOWN_MS = 60 * 1000;
const SMS_HOURLY_LIMIT = 5;
const SMS_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const SMS_RATE_LIMITS = {
    cooldownMs: PHONE_CODE_RESEND_COOLDOWN_MS,
    hourlyLimit: SMS_HOURLY_LIMIT,
    windowMs: SMS_LIMIT_WINDOW_MS
};
const MAX_PHONE_CODE_ATTEMPTS = 3;
const TWO_FACTOR_CHALLENGE_LIFETIME_SECONDS = 5 * 60;
const MAX_CHALLENGE_ATTEMPTS = 5;
const MAX_ACTIVE_CHALLENGES = 5;
const BACKUP_CODE_COUNT = 10;
const TOKEN_ISSUER = "restaurant-app";
const TOKEN_AUDIENCE = "restaurant-app-api";
const CHALLENGE_AUDIENCE = "restaurant-app-2fa";
const VALID_ROLES: Set<UserRole> = new Set(["USER", "STAFF", "ADMIN"]);

interface ResolvedChallenge {
    user: User;
    tokenHash: string;
    resetTokenHash?: string;
}

function normalizeBackupCode(code: string): string {
    return code.replace(/[\s-]/g, "");
}

function isValidEmail(email: string): boolean {
    const parts = email.split("@");
    if (parts.length !== 2 || !parts[0] || !parts[1] || /\s/.test(email)) {
        return false;
    }

    const lastDot = parts[1].lastIndexOf(".");
    return lastDot > 0 && lastDot < parts[1].length - 1;
}

function maskEmail(email: string): string {
    const atIndex = email.indexOf("@");
    if (atIndex <= 0 || atIndex === email.length - 1) {
        return "***";
    }
    const local = email.slice(0, atIndex);
    const domain = email.slice(atIndex + 1);
    const maskedLocal = local.length <= 1 ? "*" : `${local[0]}***`;
    return `${maskedLocal}@${domain}`;
}

function linkWithToken(pageUrl: string, rawToken: string): {url: string; safeUrl: string} {
    const link = new URL(pageUrl);
    link.hash = new URLSearchParams({token: rawToken}).toString();
    const url = link.toString();
    const safeUrl = url.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return {url, safeUrl};
}

export interface RegisterInput {
    name: string;
    email: string;
}

export interface CompleteRegistrationInput {
    verificationToken: string;
    phone: string;
    password: string;
}

export interface LoginInput {
    email: string;
    password: string;
}

export interface PasswordResetRequestInput {
    email: string;
}

export interface PasswordResetInput {
    resetToken: string;
    password: string;
}

export interface RegisterInitialAdminInput extends RegisterInput {
    setupToken: string;
}

export interface PromoteInitialAdminInput extends LoginInput {
    setupToken: string;
}

export interface RegistrationResult {
    user: PendingUser;
}

export type TwoFactorMethod = "totp" | "sms" | "backup";
const TWO_FACTOR_METHODS: Set<TwoFactorMethod> = new Set(["totp", "sms", "backup"]);

export interface LoginResult {
    token: string;
    user: AuthenticatedUser;
}

export interface TwoFactorChallenge {
    twoFactorRequired: true;
    challengeToken: string;
    methods: TwoFactorMethod[];
}

export interface TwoFactorLoginInput {
    challengeToken: string;
    method?: string;
    code: string;
}

export interface PasswordResetTwoFactorInput extends PasswordResetInput, TwoFactorLoginInput {
}

export interface TwoFactorConfirmation {
    password: string;
    method?: string;
    code: string;
}

export interface TwoFactorStatus {
    phoneVerified: boolean;
    totpEnabled: boolean;
    smsEnabled: boolean;
    twoFactorEnabled: boolean;
    backupCodesRemaining: number;
}

export interface VerificationDelivery {
    notifier: EmailNotifier;
    pageUrl: string;
}

export class AuthService {
    constructor(
        private readonly repository: AuthenticationRepository,
        private readonly codec: SecurityCodec,
        private readonly jwtSecret: string,
        private readonly getVerificationDelivery?: () => VerificationDelivery,
        private readonly adminSetup?: AdminSetupStore,
        private readonly getPasswordResetDelivery?: () => VerificationDelivery,
        private readonly getSmsNotifier?: () => SmsNotifier
    ) {
        if (Buffer.byteLength(jwtSecret) < 32) {
            throw new Error("AUTH_JWT_SECRET must be at least 32 bytes");
        }
    }

    async register(input: RegisterInput): Promise<RegistrationResult> {
        return this.registerWithRoles(input, ["USER"]);
    }

    async registerInitialAdmin(input: RegisterInitialAdminInput): Promise<RegistrationResult> {
        await this.ensureAdminSetupAvailable(input?.setupToken);
        return this.registerWithRoles(input, ["ADMIN"], () => {
            if (!this.adminSetup!.consume(input.setupToken)) {
                throw new InvalidTokenError();
            }
        });
    }

    async promoteInitialAdmin(input: PromoteInitialAdminInput): Promise<{ token: string; user: AuthenticatedUser }> {
        await this.ensureAdminSetupAvailable(input?.setupToken);
        const user = await this.authenticateCredentials(input);
        if (!this.adminSetup!.consume(input.setupToken)) {
            throw new InvalidTokenError();
        }
        const promoted = await this.repository.promoteToAdmin(user.id);
        if (!promoted) {
            throw new AdminSetupUnavailableError();
        }
        return {
            token: this.createToken(promoted),
            user: this.toAuthenticatedUser(promoted)
        };
    }

    private async ensureAdminSetupAvailable(setupToken: unknown): Promise<void> {
        if (!this.adminSetup || (await this.repository.hasAdmin())) {
            throw new AdminSetupUnavailableError();
        }
        if (typeof setupToken !== "string" || !this.adminSetup.isValid(setupToken)) {
            throw new InvalidTokenError();
        }
    }

    private async registerWithRoles(
        input: RegisterInput,
        roles: UserRole[],
        beforeCreate?: () => void
    ): Promise<RegistrationResult> {
        if (!this.getVerificationDelivery) {
            throw new VerificationDeliveryUnavailableError();
        }
        const delivery = this.getVerificationDelivery();

        const registration = this.validateRegistration(input);
        const emailHashes = this.codec.emailHashCandidates(registration.email);
        const existingEmail = await this.repository.findByEmailHashes(emailHashes);
        if (existingEmail) throw new AccountAlreadyExistsError();

        beforeCreate?.();

        const pendingUser: NewPendingUser = {
            name: registration.name,
            emailEnc: this.codec.emailEnc(registration.email),
            emailHash: this.codec.emailHash(registration.email)
        };
        const {rawToken, tokenHash} = this.codec.verifyTokenCreate();
        const user = await this.repository.createPendingUserWithToken(
            pendingUser,
            tokenHash,
            new Date(Date.now() + EMAIL_VERIFICATION_LIFETIME_MS),
            roles
        );

        const {url, safeUrl} = linkWithToken(delivery.pageUrl, rawToken);
        try {
            await delivery.notifier.sendVerificationEmail({
                toEmail: registration.email,
                subject: "Bitte bestätige deine E-Mail-Adresse",
                text: `Schließe deine Registrierung über diesen Link ab: ${url}\n\nBestätigungscode: ${rawToken}`,
                html: `<p>Schließe deine Registrierung über diesen Link ab:</p><p><a href="${safeUrl}">Registrierung abschließen</a></p><p>Bestätigungscode: ${rawToken}</p>`
            });
        } catch (error) {
            console.error("Verification email delivery failed.", error);
            throw new VerificationDeliveryUnavailableError();
        }

        return {
            user: this.toPendingUser(user)
        };
    }

    async completeRegistration(
        input: CompleteRegistrationInput
    ): Promise<{ token: string; user: AuthenticatedUser }> {
        const registration = this.validateCompletion(input);
        const tokenHash = this.codec.verifyTokenHash(registration.verificationToken);
        const now = new Date();
        if (!(await this.repository.hasValidEmailVerificationToken(tokenHash, now))) {
            throw new InvalidTokenError();
        }

        const phoneHashCandidates = this.codec.phoneHashCandidates(registration.phone);
        if (await this.repository.findByPhoneHashes(phoneHashCandidates)) {
            throw new AccountAlreadyExistsError();
        }

        const user = await this.repository.completeRegistration(
            tokenHash,
            now,
            {
                phoneEnc: this.codec.phoneEnc(registration.phone),
                phoneHash: this.codec.phoneHash(registration.phone),
                phoneHashCandidates,
                passwordHash: await this.codec.passwordHash(registration.password)
            }
        );
        if (!user) throw new InvalidTokenError();

        return {
            token: this.createToken(user),
            user: this.toAuthenticatedUser(user)
        };
    }

    async login(input: LoginInput): Promise<LoginResult | TwoFactorChallenge> {
        const user = await this.authenticateCredentials(input);
        const methods = this.twoFactorMethods(user);
        if (methods.length > 0) {
            return this.createChallenge(user, "LOGIN_2FA");
        }
        return {
            token: this.createToken(user),
            user: this.toAuthenticatedUser(user)
        };
    }

    async requestLoginSmsCode(challengeToken: unknown): Promise<void> {
        const challenge = await this.resolveChallenge(challengeToken, "LOGIN_2FA");
        await this.sendTwoFactorSms(challenge.user, "LOGIN_2FA");
    }

    async completeLoginTwoFactor(input: TwoFactorLoginInput): Promise<LoginResult> {
        const challenge = await this.resolveChallenge(input?.challengeToken, "LOGIN_2FA");
        await this.verifyChallengeFactor(challenge, "LOGIN_2FA", input?.method, input?.code);
        if (!(await this.repository.consumeChallenge(challenge.tokenHash, new Date(), MAX_CHALLENGE_ATTEMPTS))) {
            throw new InvalidTokenError();
        }
        return {
            token: this.createToken(challenge.user),
            user: this.toAuthenticatedUser(challenge.user)
        };
    }

    async requestPasswordReset(input: PasswordResetRequestInput): Promise<void> {
        if (!input || typeof input.email !== "string" || input.email.length > 254 || !isValidEmail(input.email.trim())) {
            throw new InvalidAuthRequestError("A valid email address is required.");
        }
        const delivery = this.passwordResetDelivery();

        const user = await this.repository.findByEmailHashes(this.codec.emailHashCandidates(input.email));
        if (!user?.is_verified) {
            return;
        }

        const {rawToken, tokenHash} = this.codec.verifyTokenCreate();
        await this.repository.replacePasswordResetToken(
            user.id,
            tokenHash,
            new Date(Date.now() + PASSWORD_RESET_LIFETIME_MS)
        );

        const {url, safeUrl} = linkWithToken(delivery.pageUrl, rawToken);
        try {
            await delivery.notifier.sendVerificationEmail({
                toEmail: this.codec.emailDec(user.emailEnc).value,
                subject: "Passwort zurücksetzen",
                text: `Über diesen Link setzt du ein neues Passwort: ${url}\n\nDer Link ist eine Stunde gültig. Falls du das nicht angefordert hast, kannst du diese E-Mail ignorieren.`,
                html: `<p>Über diesen Link setzt du ein neues Passwort:</p><p><a href="${safeUrl}">Passwort zurücksetzen</a></p><p>Der Link ist eine Stunde gültig. Falls du das nicht angefordert hast, kannst du diese E-Mail ignorieren.</p>`
            });
        } catch (error) {
            console.error("Password reset email delivery failed.", error);
        }
    }

    private passwordResetDelivery(): VerificationDelivery {
        if (!this.getPasswordResetDelivery) {
            throw new PasswordResetUnavailableError();
        }
        try {
            return this.getPasswordResetDelivery();
        } catch (error) {
            if (error instanceof VerificationDeliveryUnavailableError) throw new PasswordResetUnavailableError();
            throw error;
        }
    }

    async resetPassword(input: PasswordResetInput): Promise<TwoFactorChallenge | undefined> {
        if (!input || typeof input.resetToken !== "string" ||
            input.resetToken.length === 0 || input.resetToken.length > 256) {
            throw new InvalidAuthRequestError("A valid reset token is required.");
        }
        if (typeof input.password !== "string" || input.password.length === 0 || input.password.length > 128) {
            throw new InvalidAuthRequestError("Password must contain between 1 and 128 characters.");
        }

        const tokenHash = this.codec.verifyTokenHash(input.resetToken);
        const owner = await this.repository.findUserByPasswordResetToken(tokenHash, new Date());
        if (!owner) throw new InvalidTokenError();
        if (this.twoFactorMethods(owner).length > 0) {
            return this.createChallenge(owner, "PASSWORD_RESET_2FA", tokenHash);
        }

        const user = await this.repository.resetPassword(
            tokenHash,
            new Date(),
            await this.codec.passwordHash(input.password)
        );
        if (!user) throw new InvalidTokenError();
        return undefined;
    }

    async requestPasswordResetSmsCode(challengeToken: unknown, resetToken: unknown): Promise<void> {
        const challenge = await this.resolveResetChallenge(challengeToken, resetToken);
        await this.sendTwoFactorSms(challenge.user, "PASSWORD_RESET_2FA");
    }

    async resetPasswordWithTwoFactor(input: PasswordResetTwoFactorInput): Promise<void> {
        if (!input || typeof input.password !== "string" || input.password.length === 0 || input.password.length > 128) {
            throw new InvalidAuthRequestError("Password must contain between 1 and 128 characters.");
        }
        const challenge = await this.resolveResetChallenge(input.challengeToken, input.resetToken);
        await this.verifyChallengeFactor(challenge, "PASSWORD_RESET_2FA", input.method, input.code);
        if (!(await this.repository.consumeChallenge(challenge.tokenHash, new Date(), MAX_CHALLENGE_ATTEMPTS))) {
            throw new InvalidTokenError();
        }
        const user = await this.repository.resetPassword(
            challenge.resetTokenHash!,
            new Date(),
            await this.codec.passwordHash(input.password)
        );
        if (!user) throw new InvalidTokenError();
    }

    private async resolveResetChallenge(challengeToken: unknown, resetToken: unknown): Promise<ResolvedChallenge> {
        if (typeof resetToken !== "string" || resetToken.length === 0 || resetToken.length > 256) {
            throw new InvalidAuthRequestError("A valid reset token is required.");
        }
        const challenge = await this.resolveChallenge(challengeToken, "PASSWORD_RESET_2FA");
        if (challenge.resetTokenHash !== this.codec.verifyTokenHash(resetToken) ||
            !(await this.repository.findUserByPasswordResetToken(challenge.resetTokenHash, new Date()))) {
            throw new InvalidTokenError();
        }
        return challenge;
    }

    private async authenticateCredentials(input: LoginInput): Promise<User> {
        if (!input || typeof input.email !== "string" || input.email.length > 254 ||
            typeof input.password !== "string" || input.password.length > 128) {
            throw new InvalidAuthRequestError("Email and password are required.");
        }

        const user = await this.repository.findByEmailHashes(this.codec.emailHashCandidates(input.email));
        if (!user || !user.is_verified || !user.passwordHash ||
            !(await this.codec.passwordVerify(input.password, user.passwordHash)).valid) {
            throw new InvalidCredentialsError();
        }

        return user;
    }

    async verifyToken(token: string): Promise<AuthenticatedUser> {
        if (typeof token !== "string" || token.length === 0) {
            throw new InvalidTokenError();
        }

        let decoded: string | JwtPayload;
        try {
            decoded = jwt.verify(token, this.jwtSecret, {
                algorithms: ["HS256"],
                issuer: TOKEN_ISSUER,
                audience: TOKEN_AUDIENCE
            });
        } catch (error) {
            if (error instanceof InvalidTokenError) throw error;
            throw new InvalidTokenError();
        }
        if (typeof decoded === "string" || !this.hasValidClaims(decoded)) {
            throw new InvalidTokenError();
        }

        const payload = decoded as JwtPayload;
        const user = await this.repository.findById(payload.sub!);
        if (!user?.is_verified) throw new InvalidTokenError();
        return this.toAuthenticatedUser(user);
    }

    async listUsers(): Promise<ManagedUser[]> {
        const users = await this.repository.listVerifiedUsers();
        return users.map(user => this.toManagedUser(user));
    }

    async updateUserRoles(userId: string, roles: UserRole[]): Promise<ManagedUser> {
        if (typeof userId !== "string" || userId.trim().length === 0) {
            throw new InvalidAuthRequestError("User id is required.");
        }
        if (!Array.isArray(roles) || roles.length === 0 || !roles.every(role => VALID_ROLES.has(role))) {
            throw new InvalidAuthRequestError("At least one valid role is required.");
        }
        const uniqueRoles = [...new Set(roles)];
        const updated = await this.repository.updateUserRoles(userId, uniqueRoles);
        if (!updated) {
            throw new UserNotFoundError();
        }
        return this.toManagedUser(updated);
    }

    private validateRegistration(input: RegisterInput): RegisterInput {
        if (!input || typeof input !== "object") {
            throw new InvalidAuthRequestError("Invalid registration request.");
        }
        const {name, email} = input;
        if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
            throw new InvalidAuthRequestError("Name is required and must be at most 100 characters.");
        }
        if (typeof email !== "string" || email.length > 254 ||
            !isValidEmail(email.trim())) {
            throw new InvalidAuthRequestError("A valid email address is required.");
        }
        return {name: name.trim(), email: email.trim()};
    }

    async requestPhoneVerification(userId: string): Promise<void> {
        const notifier = this.smsNotifier();
        const user = await this.repository.findById(userId);
        if (!user?.phoneEnc) throw new UserNotFoundError();
        if (user.is_phone_verified) return;
        const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
        const now = new Date();
        const replaced = await this.repository.replaceSmsCode(
            user.id,
            "PHONE_VERIFY",
            this.codec.phoneCodeHash(user.id, "PHONE_VERIFY", code),
            new Date(now.getTime() + PHONE_CODE_LIFETIME_MS),
            now,
            SMS_RATE_LIMITS
        );
        if (!replaced.allowed) throw new TooManyRequestsError(undefined, replaced.retryAfterSeconds);
        try {
            await notifier.sendSms(
                this.codec.phoneDec(user.phoneEnc).value,
                `Dein Bestätigungscode: ${code}`
            );
        } catch (error) {
            console.error("Phone verification SMS delivery failed.", error);
            throw new SmsDeliveryUnavailableError();
        }
    }

    async confirmPhoneVerification(userId: string, code: unknown): Promise<{
        user: AuthenticatedUser;
        backupCodes?: string[]
    }> {
        if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw new InvalidTokenError();
        const user = await this.repository.confirmPhoneVerification(
            userId,
            this.codec.phoneCodeHash(userId, "PHONE_VERIFY", code),
            new Date(),
            MAX_PHONE_CODE_ATTEMPTS
        );
        if (!user) throw new InvalidTokenError();
        return {user: this.toAuthenticatedUser(user), ...(await this.ensureBackupCodes(user))};
    }

    private validateCompletion(input: CompleteRegistrationInput): CompleteRegistrationInput {
        if (!input || typeof input !== "object" ||
            typeof input.verificationToken !== "string" ||
            input.verificationToken.length === 0 || input.verificationToken.length > 256) {
            throw new InvalidAuthRequestError("A valid verification token is required.");
        }
        const {phone, password} = input;
        const normalizedPhone = normalizePhoneNumber(phone);
        if (typeof password !== "string" || password.length === 0 || password.length > 128) {
            throw new InvalidAuthRequestError("Password must contain between 1 and 128 characters.");
        }
        return {
            verificationToken: input.verificationToken,
            phone: normalizedPhone,
            password
        };
    }


    private smsNotifier(): SmsNotifier {
        if (!this.getSmsNotifier) throw new SmsDeliveryUnavailableError();
        try {
            return this.getSmsNotifier();
        } catch (error) {
            if (error instanceof VerificationDeliveryUnavailableError) throw new SmsDeliveryUnavailableError();
            throw error;
        }
    }

    private twoFactorMethods(user: User): TwoFactorMethod[] {
        const methods: TwoFactorMethod[] = [];
        if (user.phoneEnc && user.is_phone_verified) methods.push("sms");
        if (user.totpSecret) methods.push("totp");
        if (methods.length > 0) methods.push("backup");
        return methods;
    }

    private async createChallenge(user: User, type: ChallengeType, resetTokenHash?: string): Promise<TwoFactorChallenge> {
        const challengeId = randomUUID();
        const now = new Date();
        const created = await this.repository.createChallenge(
            user.id,
            type,
            this.codec.verifyTokenHash(challengeId),
            new Date(now.getTime() + TWO_FACTOR_CHALLENGE_LIFETIME_SECONDS * 1000),
            now,
            MAX_ACTIVE_CHALLENGES
        );
        if (!created.allowed) throw new TooManyRequestsError("Too many open two-factor challenges. Please try again later.", created.retryAfterSeconds);
        const challengeToken = jwt.sign(
            {purpose: type, cid: challengeId, ...(resetTokenHash ? {rth: resetTokenHash} : {})},
            this.jwtSecret,
            {
                algorithm: "HS256",
                audience: CHALLENGE_AUDIENCE,
                expiresIn: TWO_FACTOR_CHALLENGE_LIFETIME_SECONDS,
                issuer: TOKEN_ISSUER,
                subject: user.id
            }
        );
        return {twoFactorRequired: true, challengeToken, methods: this.twoFactorMethods(user)};
    }

    private async resolveChallenge(challengeToken: unknown, type: ChallengeType): Promise<ResolvedChallenge> {
        if (typeof challengeToken !== "string" || challengeToken.length === 0 || challengeToken.length > 2048) {
            throw new InvalidTokenError();
        }
        let decoded: string | JwtPayload;
        try {
            decoded = jwt.verify(challengeToken, this.jwtSecret, {
                algorithms: ["HS256"],
                issuer: TOKEN_ISSUER,
                audience: CHALLENGE_AUDIENCE
            });
        } catch {
            throw new InvalidTokenError();
        }
        if (typeof decoded === "string" || typeof decoded.sub !== "string" ||
            typeof decoded.cid !== "string" || decoded.purpose !== type) {
            throw new InvalidTokenError();
        }
        const tokenHash = this.codec.verifyTokenHash(decoded.cid);
        const now = new Date();
        if (!(await this.repository.isChallengeActive(decoded.sub, type, tokenHash, now, MAX_CHALLENGE_ATTEMPTS))) {
            throw new InvalidTokenError();
        }
        const user = await this.repository.findById(decoded.sub);
        if (!user?.is_verified) throw new InvalidTokenError();
        return {
            user,
            tokenHash,
            resetTokenHash: typeof decoded.rth === "string" ? decoded.rth : undefined
        };
    }

    private async sendTwoFactorSms(user: User, type: ChallengeType): Promise<void> {
        if (!this.twoFactorMethods(user).includes("sms") || !user.phoneEnc) {
            throw new InvalidAuthRequestError("SMS is not available as a two-factor method for this account.");
        }
        const notifier = this.smsNotifier();
        const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
        const now = new Date();
        const stored = await this.repository.replaceSmsCode(
            user.id,
            type,
            this.codec.phoneCodeHash(user.id, type, code),
            new Date(now.getTime() + PHONE_CODE_LIFETIME_MS),
            now,
            SMS_RATE_LIMITS
        );
        if (!stored.allowed) throw new TooManyRequestsError(undefined, stored.retryAfterSeconds);
        try {
            await notifier.sendSms(this.codec.phoneDec(user.phoneEnc).value, 'Dein Anmeldecode: ' + code);
        } catch (error) {
            console.error("Two-factor SMS delivery failed.", error);
            throw new SmsDeliveryUnavailableError();
        }
    }

    private async verifyChallengeFactor(challenge: ResolvedChallenge, smsType: ChallengeType, method: unknown, code: unknown): Promise<void> {
        if (typeof code !== "string" || code.trim().length === 0 || code.length > 64) {
            throw new InvalidAuthRequestError("A two-factor code is required.");
        }
        const chosen = this.chooseMethod(challenge.user, method);
        if (!(await this.verifyFactor(challenge.user, chosen, code, smsType))) {
            await this.repository.registerChallengeFailure(challenge.tokenHash, MAX_CHALLENGE_ATTEMPTS);
            throw new InvalidCredentialsError();
        }
    }

    /** SMS is the default method; TOTP is the default only when SMS is not available. */
    private chooseMethod(user: User, method: unknown): TwoFactorMethod {
        if (method === undefined || method === null || method === "") {
            const methods = this.twoFactorMethods(user);
            return methods.includes("sms") ? "sms" : "totp";
        }
        if (typeof method !== "string" || !TWO_FACTOR_METHODS.has(method as TwoFactorMethod)) {
            throw new InvalidAuthRequestError("Unknown two-factor method.");
        }
        return method as TwoFactorMethod;
    }

    private async verifyFactor(user: User, method: TwoFactorMethod, code: string, smsType: ChallengeType = "LOGIN_2FA"): Promise<boolean> {
        if (!this.twoFactorMethods(user).includes(method)) {
            return false;
        }
        if (method === "totp") {
            return this.codec.totpVerify(user.totpSecret!, code);
        }
        if (method === "backup") {
            return this.repository.consumeBackupCode(user.id, this.codec.verifyTokenHash(normalizeBackupCode(code)));
        }
        return this.repository.consumeSmsCode(
            user.id,
            smsType,
            this.codec.phoneCodeHash(user.id, smsType, code),
            new Date(),
            MAX_PHONE_CODE_ATTEMPTS
        );
    }

    async getTwoFactorStatus(userId: string): Promise<TwoFactorStatus> {
        const user = await this.requireUser(userId);
        return {
            phoneVerified: user.is_phone_verified,
            totpEnabled: user.totpSecret !== null,
            smsEnabled: user.phoneEnc !== null && user.is_phone_verified,
            twoFactorEnabled: this.twoFactorMethods(user).length > 0,
            backupCodesRemaining: await this.repository.countUnusedBackupCodes(user.id)
        };
    }

    async startTotpSetup(userId: string): Promise<{secret: string; otpauthUri: string}> {
        const user = await this.requireUser(userId);
        if (user.totpSecret) {
            throw new InvalidAuthRequestError("TOTP is already enabled.");
        }
        const setup = this.codec.totpCreate("Restaurant", this.codec.emailDec(user.emailEnc).value);
        await this.repository.savePendingTotpSecret(user.id, setup.encryptedSecret);
        return {secret: setup.plainSecret, otpauthUri: setup.otpauthUri};
    }

    async confirmTotpSetup(userId: string, code: unknown): Promise<{backupCodes?: string[]}> {
        const user = await this.requireUser(userId);
        if (!user.totpPendingSecret) {
            throw new InvalidAuthRequestError("No TOTP setup is pending.");
        }
        if (typeof code !== "string" || !this.codec.totpVerify(user.totpPendingSecret, code)) {
            throw new InvalidCredentialsError();
        }
        const activated = await this.repository.activateTotp(user.id);
        if (!activated) throw new InvalidAuthRequestError("No TOTP setup is pending.");
        return this.ensureBackupCodes(activated);
    }

    async requestTwoFactorSmsCode(userId: string): Promise<void> {
        const user = await this.requireUser(userId);
        await this.sendTwoFactorSms(user, "LOGIN_2FA");
    }

    async disableTwoFactor(userId: string, input: TwoFactorConfirmation): Promise<void> {
        const user = await this.confirmTwoFactorAction(userId, input);
        await this.repository.disableTwoFactor(user.id);
    }

    async regenerateBackupCodes(userId: string, input: TwoFactorConfirmation): Promise<{backupCodes: string[]}> {
        const user = await this.confirmTwoFactorAction(userId, input);
        if (this.twoFactorMethods(user).length === 0) {
            throw new InvalidAuthRequestError("Two-factor authentication is not enabled.");
        }
        return {backupCodes: await this.createBackupCodes(user.id)};
    }

    private async confirmTwoFactorAction(userId: string, input: TwoFactorConfirmation): Promise<User> {
        const user = await this.requireUser(userId);
        if (!input || typeof input.password !== "string" || input.password.length > 128) {
            throw new InvalidAuthRequestError("Password, two-factor method, and code are required.");
        }
        if (!user.passwordHash || !(await this.codec.passwordVerify(input.password, user.passwordHash)).valid) {
            throw new InvalidCredentialsError();
        }
        if (typeof input.code !== "string") {
            throw new InvalidAuthRequestError("Password and two-factor code are required.");
        }
        if (!(await this.verifyFactor(user, this.chooseMethod(user, input.method), input.code))) {
            throw new InvalidCredentialsError();
        }
        return user;
    }

    private async ensureBackupCodes(user: User): Promise<{backupCodes?: string[]}> {
        if (await this.repository.countUnusedBackupCodes(user.id) > 0) {
            return {};
        }
        return {backupCodes: await this.createBackupCodes(user.id)};
    }

    private async createBackupCodes(userId: string): Promise<string[]> {
        const codes = Array.from({length: BACKUP_CODE_COUNT}, () => {
            const raw = randomInt(0, 1_000_000_000).toString().padStart(9, "0");
            return raw.slice(0, 3) + "-" + raw.slice(3, 6) + "-" + raw.slice(6);
        });
        await this.repository.replaceBackupCodes(userId, codes.map(code => this.codec.verifyTokenHash(normalizeBackupCode(code))));
        return codes;
    }

    private async requireUser(userId: string): Promise<User> {
        const user = await this.repository.findById(userId);
        if (!user?.is_verified) throw new UserNotFoundError();
        return user;
    }

    private createToken(user: User): string {
        return jwt.sign(
            {roles: user.roles},
            this.jwtSecret,
            {
                algorithm: "HS256",
                audience: TOKEN_AUDIENCE,
                expiresIn: TOKEN_LIFETIME_SECONDS,
                issuer: TOKEN_ISSUER,
                subject: user.id
            }
        );
    }

    private hasValidClaims(payload: JwtPayload): boolean {
        return typeof payload.sub === "string" &&
            typeof payload.exp === "number" &&
            Array.isArray(payload.roles) &&
            payload.roles.length > 0 &&
            payload.roles.every(role => VALID_ROLES.has(role));
    }

    private toPendingUser(user: User): PendingUser {
        return {id: user.id, name: user.name, roles: user.roles, is_verified: user.is_verified};
    }

    private toAuthenticatedUser(user: User): AuthenticatedUser {
        return {id: user.id, name: user.name, roles: user.roles};
    }

    private toManagedUser(user: User): ManagedUser {
        return {
            id: user.id,
            name: user.name,
            email: maskEmail(this.codec.emailDec(user.emailEnc).value),
            roles: user.roles
        };
    }
}
